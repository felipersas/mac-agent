//! Keeps one sidecar alive: handshake, liveness, restart with backoff.

use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use tokio::sync::{Notify, mpsc};
use tokio::time::{Instant, sleep, timeout};

use super::{Endpoint, SidecarEvent, SidecarState, Spawner, StateSink, generate_token};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Copy)]
pub struct Timings {
    /// Maximum wait for the `ready` message after spawning.
    pub ready_timeout: Duration,
    /// A ready sidecar silent for this long is considered hung.
    pub heartbeat_timeout: Duration,
    /// A sidecar that stayed ready this long resets the failure count.
    pub stable_after: Duration,
    pub backoff_base: Duration,
    /// Consecutive failures before giving up until a manual retry.
    pub max_failures: u32,
}

impl Default for Timings {
    fn default() -> Self {
        Self {
            ready_timeout: Duration::from_secs(10),
            heartbeat_timeout: Duration::from_secs(8),
            stable_after: Duration::from_secs(30),
            backoff_base: Duration::from_millis(500),
            max_failures: 5,
        }
    }
}

/// Delay before restart attempt number `failures` (1-based): base, 2x, 4x...
pub fn backoff(base: Duration, failures: u32) -> Duration {
    let exponent = failures.saturating_sub(1).min(16);
    base.saturating_mul(1u32 << exponent)
}

#[derive(Debug)]
struct Shared {
    state: SidecarState,
    endpoint: Option<Endpoint>,
}

/// Cheap, cloneable view of the supervisor used by Tauri commands.
#[derive(Clone)]
pub struct SupervisorHandle {
    shared: Arc<Mutex<Shared>>,
    retry: Arc<Notify>,
    shutdown: Arc<Notify>,
}

impl SupervisorHandle {
    fn lock(&self) -> std::sync::MutexGuard<'_, Shared> {
        self.shared.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn state(&self) -> SidecarState {
        self.lock().state
    }

    pub fn endpoint(&self) -> AppResult<Endpoint> {
        let shared = self.lock();
        shared
            .endpoint
            .clone()
            .ok_or_else(|| AppError::SidecarNotReady(format!("{:?}", shared.state).to_lowercase()))
    }

    /// Restarts supervision after it gave up. No effect in any other state.
    pub fn retry(&self) {
        if self.state() == SidecarState::Unavailable {
            self.retry.notify_one();
        }
    }

    pub fn shutdown(&self) {
        self.shutdown.notify_one();
    }
}

enum Outcome {
    /// The sidecar was ready long enough to be considered healthy before ending.
    Stable,
    Failed,
}

pub struct Supervisor<S, K> {
    spawner: S,
    sink: K,
    timings: Timings,
    allowed_origins: Vec<String>,
    handle: SupervisorHandle,
}

impl<S: Spawner, K: StateSink> Supervisor<S, K> {
    pub fn new(
        spawner: S,
        sink: K,
        timings: Timings,
        allowed_origins: Vec<String>,
    ) -> (Self, SupervisorHandle) {
        let handle = SupervisorHandle {
            shared: Arc::new(Mutex::new(Shared {
                state: SidecarState::Starting,
                endpoint: None,
            })),
            retry: Arc::new(Notify::new()),
            shutdown: Arc::new(Notify::new()),
        };
        let supervisor = Self {
            spawner,
            sink,
            timings,
            allowed_origins,
            handle: handle.clone(),
        };
        (supervisor, handle)
    }

    fn set_state(&self, state: SidecarState, endpoint: Option<Endpoint>) {
        {
            let mut shared = self.handle.lock();
            shared.state = state;
            shared.endpoint = endpoint;
        }
        self.sink.state_changed(state);
    }

    /// Runs until [`SupervisorHandle::shutdown`] is called.
    pub async fn run(self) {
        let mut failures = 0u32;
        let mut next_state = SidecarState::Starting;
        loop {
            self.set_state(next_state, None);
            next_state = SidecarState::Restarting;

            let outcome = tokio::select! {
                outcome = self.run_once() => outcome,
                () = self.handle.shutdown.notified() => return,
            };
            match outcome {
                Outcome::Stable => failures = 0,
                Outcome::Failed => failures += 1,
            }

            if failures >= self.timings.max_failures {
                self.set_state(SidecarState::Unavailable, None);
                tokio::select! {
                    () = self.handle.retry.notified() => {}
                    () = self.handle.shutdown.notified() => return,
                }
                failures = 0;
                next_state = SidecarState::Starting;
                continue;
            }

            self.set_state(SidecarState::Restarting, None);
            let delay = backoff(self.timings.backoff_base, failures.max(1));
            tokio::select! {
                () = sleep(delay) => {}
                () = self.handle.shutdown.notified() => return,
            }
        }
    }

    /// One sidecar lifetime. The process is terminated when this returns,
    /// because the handle (and its guard) is dropped.
    async fn run_once(&self) -> Outcome {
        let token = match generate_token() {
            Ok(token) => token,
            Err(error) => {
                tracing::error!(%error, "cannot generate sidecar token");
                return Outcome::Failed;
            }
        };
        let mut sidecar = match self.spawner.spawn(&token, &self.allowed_origins) {
            Ok(sidecar) => sidecar,
            Err(error) => {
                tracing::warn!(%error, "sidecar spawn failed");
                return Outcome::Failed;
            }
        };

        let ready = timeout(self.timings.ready_timeout, wait_ready(&mut sidecar.events)).await;
        let Ok(Some(port)) = ready else {
            tracing::warn!("sidecar did not become ready");
            return Outcome::Failed;
        };

        let ready_at = Instant::now();
        self.set_state(
            SidecarState::Ready,
            Some(Endpoint {
                base_url: format!("http://127.0.0.1:{port}"),
                token,
            }),
        );

        loop {
            match timeout(self.timings.heartbeat_timeout, sidecar.events.recv()).await {
                Ok(Some(SidecarEvent::Heartbeat | SidecarEvent::Ready { .. })) => {}
                Ok(Some(SidecarEvent::Exited) | None) => {
                    tracing::warn!("sidecar exited");
                    break;
                }
                Err(_) => {
                    tracing::warn!("sidecar stopped sending heartbeats");
                    break;
                }
            }
        }

        if ready_at.elapsed() >= self.timings.stable_after {
            Outcome::Stable
        } else {
            Outcome::Failed
        }
    }
}

async fn wait_ready(events: &mut mpsc::Receiver<SidecarEvent>) -> Option<u16> {
    loop {
        match events.recv().await? {
            SidecarEvent::Ready { port } => return Some(port),
            SidecarEvent::Heartbeat => {}
            SidecarEvent::Exited => return None,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;

    use super::*;
    use crate::sidecar::SidecarHandle;

    #[derive(Clone)]
    enum Step {
        Ready(u16),
        /// Send heartbeats every second for this long.
        Alive(Duration),
        /// Send heartbeats forever.
        AliveForever,
        /// Stay silent forever without exiting.
        Hang,
        Exit,
    }

    enum Script {
        SpawnError,
        Run(Vec<Step>),
    }

    #[derive(Default)]
    struct FakeSpawner {
        scripts: Mutex<VecDeque<Script>>,
        tokens: Arc<Mutex<Vec<String>>>,
    }

    impl FakeSpawner {
        fn new(scripts: Vec<Script>) -> Self {
            Self {
                scripts: Mutex::new(scripts.into()),
                tokens: Arc::default(),
            }
        }
    }

    impl Spawner for FakeSpawner {
        fn spawn(&self, token: &str, _origins: &[String]) -> AppResult<SidecarHandle> {
            self.tokens
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push(token.to_string());
            let script = self
                .scripts
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .pop_front()
                .unwrap_or(Script::SpawnError);
            let Script::Run(steps) = script else {
                return Err(AppError::SidecarSpawn("scripted failure".into()));
            };
            let (tx, rx) = mpsc::channel(16);
            tokio::spawn(async move {
                for step in steps {
                    match step {
                        Step::Ready(port) => {
                            let _ = tx.send(SidecarEvent::Ready { port }).await;
                        }
                        Step::Alive(total) => {
                            let end = Instant::now() + total;
                            while Instant::now() < end {
                                sleep(Duration::from_secs(1)).await;
                                let _ = tx.send(SidecarEvent::Heartbeat).await;
                            }
                        }
                        Step::AliveForever => loop {
                            sleep(Duration::from_secs(1)).await;
                            if tx.send(SidecarEvent::Heartbeat).await.is_err() {
                                return;
                            }
                        },
                        Step::Hang => {
                            tx.closed().await;
                            return;
                        }
                        Step::Exit => {
                            let _ = tx.send(SidecarEvent::Exited).await;
                            return;
                        }
                    }
                }
            });
            Ok(SidecarHandle {
                events: rx,
                guard: Box::new(()),
            })
        }
    }

    #[derive(Clone, Default)]
    struct RecordingSink(Arc<Mutex<Vec<SidecarState>>>);

    impl StateSink for RecordingSink {
        fn state_changed(&self, state: SidecarState) {
            self.0
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push(state);
        }
    }

    struct Harness {
        handle: SupervisorHandle,
        states: RecordingSink,
        tokens: Arc<Mutex<Vec<String>>>,
        task: tokio::task::JoinHandle<()>,
    }

    fn start(scripts: Vec<Script>) -> Harness {
        let spawner = FakeSpawner::new(scripts);
        let tokens = Arc::clone(&spawner.tokens);
        let states = RecordingSink::default();
        let (supervisor, handle) =
            Supervisor::new(spawner, states.clone(), Timings::default(), vec![]);
        let task = tokio::spawn(supervisor.run());
        Harness {
            handle,
            states,
            tokens,
            task,
        }
    }

    fn tokens(harness: &Harness) -> Vec<String> {
        harness
            .tokens
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    fn states(harness: &Harness) -> Vec<SidecarState> {
        let mut states = harness
            .states
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone();
        states.dedup();
        states
    }

    fn port(harness: &Harness) -> Option<String> {
        harness.handle.endpoint().ok().map(|e| e.base_url)
    }

    #[test]
    fn backoff_doubles_from_the_base() {
        let base = Duration::from_millis(500);
        let delays: Vec<u64> = (1..=5)
            .map(|n| backoff(base, n).as_millis() as u64)
            .collect();
        assert_eq!(delays, vec![500, 1000, 2000, 4000, 8000]);
    }

    #[tokio::test(start_paused = true)]
    async fn becomes_ready_with_endpoint_and_token() {
        let harness = start(vec![Script::Run(vec![
            Step::Ready(5000),
            Step::AliveForever,
        ])]);
        sleep(Duration::from_secs(1)).await;

        assert_eq!(harness.handle.state(), SidecarState::Ready);
        let endpoint = harness.handle.endpoint().unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(endpoint.base_url, "http://127.0.0.1:5000");
        assert_eq!(endpoint.token, tokens(&harness)[0]);
        assert_eq!(endpoint.token.len(), 64);
    }

    #[tokio::test(start_paused = true)]
    async fn endpoint_is_an_error_until_ready() {
        let harness = start(vec![Script::Run(vec![Step::Hang])]);
        sleep(Duration::from_secs(1)).await;
        assert!(matches!(
            harness.handle.endpoint(),
            Err(AppError::SidecarNotReady(_))
        ));
    }

    #[tokio::test(start_paused = true)]
    async fn restarts_after_a_crash_with_a_new_token() {
        let harness = start(vec![
            Script::Run(vec![
                Step::Ready(1),
                Step::Alive(Duration::from_secs(60)),
                Step::Exit,
            ]),
            Script::Run(vec![Step::Ready(2), Step::AliveForever]),
        ]);
        sleep(Duration::from_secs(70)).await;

        assert_eq!(port(&harness).as_deref(), Some("http://127.0.0.1:2"));
        let tokens = tokens(&harness);
        assert_eq!(tokens.len(), 2);
        assert_ne!(tokens[0], tokens[1]);
        assert_eq!(
            states(&harness),
            vec![
                SidecarState::Starting,
                SidecarState::Ready,
                SidecarState::Restarting,
                SidecarState::Ready
            ]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn ready_timeout_counts_as_failure_and_restarts() {
        let harness = start(vec![
            Script::Run(vec![Step::Hang]),
            Script::Run(vec![Step::Ready(3), Step::AliveForever]),
        ]);
        sleep(Duration::from_secs(9)).await;
        assert_ne!(harness.handle.state(), SidecarState::Ready);
        sleep(Duration::from_secs(5)).await;
        assert_eq!(port(&harness).as_deref(), Some("http://127.0.0.1:3"));
    }

    #[tokio::test(start_paused = true)]
    async fn missing_heartbeats_trigger_a_restart() {
        let harness = start(vec![
            Script::Run(vec![Step::Ready(1), Step::Hang]),
            Script::Run(vec![Step::Ready(2), Step::AliveForever]),
        ]);
        sleep(Duration::from_secs(2)).await;
        assert_eq!(port(&harness).as_deref(), Some("http://127.0.0.1:1"));
        sleep(Duration::from_secs(10)).await;
        assert_eq!(port(&harness).as_deref(), Some("http://127.0.0.1:2"));
    }

    #[tokio::test(start_paused = true)]
    async fn gives_up_after_five_failures_until_retry() {
        let mut scripts: Vec<Script> = (0..5).map(|_| Script::SpawnError).collect();
        scripts.push(Script::Run(vec![Step::Ready(9), Step::AliveForever]));
        let harness = start(scripts);

        sleep(Duration::from_secs(60)).await;
        assert_eq!(harness.handle.state(), SidecarState::Unavailable);
        assert_eq!(tokens(&harness).len(), 5);

        // Still unavailable without a manual retry.
        sleep(Duration::from_secs(600)).await;
        assert_eq!(tokens(&harness).len(), 5);

        harness.handle.retry();
        sleep(Duration::from_secs(1)).await;
        assert_eq!(port(&harness).as_deref(), Some("http://127.0.0.1:9"));
    }

    #[tokio::test(start_paused = true)]
    async fn quick_crashes_after_ready_also_count_towards_giving_up() {
        let scripts: Vec<Script> = (0..5)
            .map(|_| Script::Run(vec![Step::Ready(1), Step::Exit]))
            .collect();
        let harness = start(scripts);
        sleep(Duration::from_secs(60)).await;
        assert_eq!(harness.handle.state(), SidecarState::Unavailable);
    }

    #[tokio::test(start_paused = true)]
    async fn retry_is_ignored_unless_unavailable() {
        let harness = start(vec![Script::Run(vec![Step::Ready(1), Step::AliveForever])]);
        sleep(Duration::from_secs(1)).await;
        harness.handle.retry();
        sleep(Duration::from_secs(5)).await;
        assert_eq!(tokens(&harness).len(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn shutdown_stops_supervision() {
        let harness = start(vec![Script::Run(vec![Step::Ready(1), Step::AliveForever])]);
        sleep(Duration::from_secs(1)).await;
        harness.handle.shutdown();
        let finished = timeout(Duration::from_secs(5), harness.task).await;
        assert!(finished.is_ok());
    }
}
