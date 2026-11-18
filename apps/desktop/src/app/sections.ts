import {
  Activity,
  ChartLine,
  FileText,
  type LucideIcon,
  MessageSquare,
  Settings,
  Wrench,
} from "lucide-react";

export interface Section {
  readonly path: "/" | "/history" | "/chat" | "/reports" | "/actions" | "/settings";
  readonly label: string;
  readonly icon: LucideIcon;
}

/** Primary navigation, in sidebar order. The index + 1 is the Cmd shortcut. */
export const SECTIONS: readonly Section[] = [
  { path: "/", label: "Overview", icon: Activity },
  { path: "/history", label: "History", icon: ChartLine },
  { path: "/chat", label: "Chat", icon: MessageSquare },
  { path: "/reports", label: "Reports", icon: FileText },
  { path: "/actions", label: "Actions", icon: Wrench },
  { path: "/settings", label: "Settings", icon: Settings },
];
