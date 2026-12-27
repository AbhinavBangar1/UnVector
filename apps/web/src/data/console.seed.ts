export type ConsoleTabId = "metrics" | "logs" | "api-keys" | "webhooks" | "mcp-server";

export interface ConsoleTabMeta {
  id: ConsoleTabId;
  label: string;
  title: string;
  subtitle: string;
}

export interface KpiMetric {
  label: string;
  value: string;
  sublabel: string;
}

export interface DailySeriesPoint {
  dayLabel: string;
  successful: number;
  unsuccessful: number;
}

export interface ApiRequestLogEntry {
  id: string;
  statusCode: number;
  request: string;
  subjectHash: string;
  result: string;
  when: string;
  blocked: boolean;
}

export interface AgentActivityEntry {
  id: string;
  agent: string;
  tool: string;
  outcome: string;
  tone: "amber" | "red" | "blue" | "emerald";
  when: string;
}

export interface ApiKeyEntry {
  id: string;
  name: string;
  maskedKey: string;
  requests30d: string;
  lastUsed: string;
}

export interface WebhookEntry {
  id: string;
  endpoint: string;
  events: string;
  secret: string;
  deliveryRate: string;
}

export interface McpToolPermissionEntry {
  id: string;
  name: string;
  isMono: boolean;
  accessLabel: string;
  accessTone: "blue" | "emerald" | "red";
  description: string;
  enabled: boolean;
  locked: boolean;
}

export const CONSOLE_TABS: ConsoleTabMeta[] = [
  {
    id: "metrics",
    label: "Metrics",
    title: "Metrics",
    subtitle: "Request and agent activity over time",
  },
  {
    id: "logs",
    label: "Logs",
    title: "Logs",
    subtitle: "API requests and agent tool calls",
  },
  {
    id: "api-keys",
    label: "API keys",
    title: "API keys",
    subtitle: "Keys for your backend",
  },
  {
    id: "webhooks",
    label: "Webhooks",
    title: "Webhooks",
    subtitle: "Signed events sent to your systems",
  },
  {
    id: "mcp-server",
    label: "MCP server",
    title: "MCP server",
    subtitle: "Control how AI agents use UnVector",
  },
];

export const REST_API_METRICS_SEED: KpiMetric[] = [
  { label: "Total requests", value: "1,282", sublabel: "Last 30 days" },
  { label: "Successful", value: "1,219", sublabel: "95.1% of requests" },
  { label: "Client errors (4xx)", value: "51", sublabel: "Includes locked receipts" },
  { label: "Server errors (5xx)", value: "12", sublabel: "0.9% of requests" },
  { label: "Median latency", value: "64 ms", sublabel: "All endpoints" },
  { label: "Webhook delivery", value: "99.9%", sublabel: "2 endpoints" },
];

export const REST_API_DAILY_SERIES_SEED: DailySeriesPoint[] = [
  { dayLabel: "Day 1", successful: 82, unsuccessful: 4 },
  { dayLabel: "Day 2", successful: 86, unsuccessful: 3 },
  { dayLabel: "Day 3", successful: 76, unsuccessful: 5 },
  { dayLabel: "Day 4", successful: 96, unsuccessful: 3 },
  { dayLabel: "Day 5", successful: 102, unsuccessful: 5 },
  { dayLabel: "Day 6", successful: 62, unsuccessful: 2 },
  { dayLabel: "Day 7", successful: 54, unsuccessful: 0 },
  { dayLabel: "Day 8", successful: 92, unsuccessful: 4 },
  { dayLabel: "Day 9", successful: 100, unsuccessful: 5 },
  { dayLabel: "Day 10", successful: 108, unsuccessful: 7 },
  { dayLabel: "Day 11", successful: 110, unsuccessful: 8 },
  { dayLabel: "Day 12", successful: 94, unsuccessful: 5 },
  { dayLabel: "Day 13", successful: 68, unsuccessful: 3 },
  { dayLabel: "Day 14", successful: 64, unsuccessful: 2 },
];

export const MCP_AGENT_METRICS_SEED: KpiMetric[] = [
  { label: "Tool calls", value: "214", sublabel: "Last 30 days" },
  { label: "Successful", value: "181", sublabel: "84.6% of calls" },
  { label: "Blocked", value: "27", sublabel: "Locked or needs approval" },
  { label: "Failed", value: "6", sublabel: "2.8% of calls" },
  { label: "Agent sessions", value: "2", sublabel: "Active now" },
  { label: "Tools enabled", value: "4 of 4", sublabel: "Server runs over stdio" },
];

export const MCP_AGENT_DAILY_SERIES_SEED: DailySeriesPoint[] = [
  { dayLabel: "Day 1", successful: 14, unsuccessful: 2 },
  { dayLabel: "Day 2", successful: 20, unsuccessful: 0 },
  { dayLabel: "Day 3", successful: 12, unsuccessful: 3 },
  { dayLabel: "Day 4", successful: 18, unsuccessful: 1 },
  { dayLabel: "Day 5", successful: 24, unsuccessful: 1 },
  { dayLabel: "Day 6", successful: 7, unsuccessful: 0 },
  { dayLabel: "Day 7", successful: 5, unsuccessful: 0 },
  { dayLabel: "Day 8", successful: 16, unsuccessful: 1 },
  { dayLabel: "Day 9", successful: 23, unsuccessful: 2 },
  { dayLabel: "Day 10", successful: 26, unsuccessful: 2 },
  { dayLabel: "Day 11", successful: 22, unsuccessful: 3 },
  { dayLabel: "Day 12", successful: 17, unsuccessful: 2 },
  { dayLabel: "Day 13", successful: 9, unsuccessful: 1 },
  { dayLabel: "Day 14", successful: 13, unsuccessful: 3 },
];

export const API_REQUEST_LOGS_SEED: ApiRequestLogEntry[] = [
  {
    id: "req-log-1",
    statusCode: 202,
    request: "POST /erasure",
    subjectHash: "v1:7ef85e...27bea",
    result: "Job accepted",
    when: "2 min ago",
    blocked: false,
  },
  {
    id: "req-log-2",
    statusCode: 409,
    request: "GET /erasure/:id/receipt",
    subjectHash: "v1:7ef85e...27bea",
    result: "Certificate locked",
    when: "1 min ago",
    blocked: true,
  },
  {
    id: "req-log-3",
    statusCode: 200,
    request: "GET /erasure/:id/receipt",
    subjectHash: "v1:de1b83...10e1",
    result: "Receipt delivered",
    when: "19 min ago",
    blocked: false,
  },
  {
    id: "req-log-4",
    statusCode: 200,
    request: "POST /erasure/preview",
    subjectHash: "v1:350f88...05e7",
    result: "17 records mapped",
    when: "41 min ago",
    blocked: false,
  },
];

export const AGENT_ACTIVITY_SEED: AgentActivityEntry[] = [
  {
    id: "agt-1",
    agent: "Claude Desktop",
    tool: "unvector_request_erasure",
    outcome: "Needs action",
    tone: "amber",
    when: "3 min ago",
  },
  {
    id: "agt-2",
    agent: "Claude Desktop",
    tool: "unvector_verify_receipt",
    outcome: "Certificate locked",
    tone: "red",
    when: "2 min ago",
  },
  {
    id: "agt-3",
    agent: "Ops Copilot",
    tool: "unvector_scan_preview",
    outcome: "17 records mapped",
    tone: "blue",
    when: "18 min ago",
  },
  {
    id: "agt-4",
    agent: "Ops Copilot",
    tool: "unvector_verify_receipt",
    outcome: "Signature verified",
    tone: "emerald",
    when: "32 min ago",
  },
];

export const API_KEYS_SEED: ApiKeyEntry[] = [
  {
    id: "key-prod",
    name: "Production account deletion",
    maskedKey: "uv_live_••••894a",
    requests30d: "1,248",
    lastUsed: "2 min ago",
  },
  {
    id: "key-sandbox",
    name: "Sandbox",
    maskedKey: "uv_demo_••••2026",
    requests30d: "34",
    lastUsed: "14 min ago",
  },
];

export const WEBHOOKS_SEED: WebhookEntry[] = [
  {
    id: "wh-1",
    endpoint: "https://api.acmecorp.com/webhooks/unvector",
    events: "needs_action, completed",
    secret: "whsec_••••91af",
    deliveryRate: "99.8%",
  },
  {
    id: "wh-2",
    endpoint: "https://compliance-siem.acmecorp.internal/events",
    events: "certified",
    secret: "whsec_••••44c0",
    deliveryRate: "100%",
  },
];

export const MCP_TOOL_PERMISSIONS_SEED: McpToolPermissionEntry[] = [
  {
    id: "tool-preview",
    name: "unvector_scan_preview",
    isMono: true,
    accessLabel: "Read only",
    accessTone: "blue",
    description: "Counts records and policy outcomes without changing data",
    enabled: true,
    locked: false,
  },
  {
    id: "tool-request",
    name: "unvector_request_erasure",
    isMono: true,
    accessLabel: "Starts jobs",
    accessTone: "emerald",
    description: "Starts an erasure with an automatic idempotency key",
    enabled: true,
    locked: false,
  },
  {
    id: "tool-status",
    name: "unvector_get_job_status",
    isMono: true,
    accessLabel: "Read only",
    accessTone: "blue",
    description: "Shows progress, quarantined items and pending approvals",
    enabled: true,
    locked: false,
  },
  {
    id: "tool-verify",
    name: "unvector_verify_receipt",
    isMono: true,
    accessLabel: "Read only",
    accessTone: "blue",
    description: "Returns the signed receipt, or why it is locked",
    enabled: true,
    locked: false,
  },
  {
    id: "gate-hold",
    name: "Approve legal hold",
    isMono: false,
    accessLabel: "Console only",
    accessTone: "red",
    description: "Requires human review",
    enabled: false,
    locked: true,
  },
  {
    id: "gate-purge",
    name: "Purge quarantined data",
    isMono: false,
    accessLabel: "Console only",
    accessTone: "red",
    description: "Requires human review",
    enabled: false,
    locked: true,
  },
];

export const MCP_CLIENT_CONFIG_SNIPPET = `{
  "mcpServers": {
    "unvector": {
      "command": "npx",
      "args": ["tsx", "mcp/server.ts"],
      "env": { "UNVECTOR_API_KEY": "<your key>" }
    }
  }
}`;
