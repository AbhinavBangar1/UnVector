import type { ConnectorType } from "@unvector/shared";
import { Webhook } from "lucide-react";

interface ConnectorLogoProps {
  type: ConnectorType;
  size?: number;
}

/** Official-style brand SVG marks for all 7 built-in connectors + custom webhook */
export function ConnectorLogo({ type, size = 22 }: ConnectorLogoProps) {
  switch (type) {
    case "POSTGRES":
      // Supabase official geometric lightning prism
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M13.68 20.66C13.17 21.3 12.14 20.95 12.12 20.13L11.94 13.06H19.65C20.66 13.06 21.23 14.22 20.6 15.01L13.68 20.66Z"
            fill="#3ECF8E"
          />
          <path
            d="M10.32 3.34C10.83 2.7 11.86 3.05 11.88 3.87L12.06 10.94H4.35C3.34 10.94 2.77 9.78 3.4 8.99L10.32 3.34Z"
            fill="#249361"
          />
        </svg>
      );

    case "UPSTASH_VECTOR":
      // Upstash emerald geometric spiral/arc waves mark
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M4 16.5C4 11.8 7.8 8 12.5 8C16.4 8 19.6 10.6 20.6 14.2"
            stroke="#00E9A3"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M7.6 16.5C7.6 13.8 9.8 11.6 12.5 11.6C14.7 11.6 16.6 13.1 17.2 15.1"
            stroke="#10B981"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <circle cx="12.5" cy="16.5" r="2.2" fill="#059669" />
        </svg>
      );

    case "HUBSPOT_CRM":
      // HubSpot signature sprocket with 3 radial nodes
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M16.5 8.9V6.15C17.28 5.8 17.82 5.02 17.82 4.12C17.82 2.9 16.83 1.9 15.6 1.9C14.37 1.9 13.38 2.9 13.38 4.12C13.38 5.02 13.92 5.8 14.7 6.15V8.9C13.5 9.1 12.42 9.65 11.58 10.45L6.52 7.53C6.58 7.3 6.62 7.06 6.62 6.8C6.62 5.42 5.5 4.3 4.12 4.3C2.74 4.3 1.62 5.42 1.62 6.8C1.62 8.18 2.74 9.3 4.12 9.3C4.82 9.3 5.45 9 5.9 8.53L10.88 11.4C10.52 12.1 10.32 12.9 10.32 13.75C10.32 14.66 10.55 15.52 10.95 16.27L8.92 18.3C8.65 18.18 8.35 18.12 8.03 18.12C6.83 18.12 5.86 19.09 5.86 20.29C5.86 21.49 6.83 22.46 8.03 22.46C9.23 22.46 10.2 21.49 10.2 20.29C10.2 19.97 10.13 19.67 10.01 19.4L12.02 17.39C13.02 18.3 14.34 18.85 15.8 18.85C18.89 18.85 21.4 16.34 21.4 13.25C21.4 10.67 19.34 8.53 16.5 8.9ZM15.6 16.12C14.02 16.12 12.73 14.84 12.73 13.25C12.73 11.67 14.02 10.38 15.6 10.38C17.19 10.38 18.47 11.67 18.47 13.25C18.47 14.84 17.19 16.12 15.6 16.12Z"
            fill="#FF7A59"
          />
        </svg>
      );

    case "R2_LOGS":
      // Cloudflare orange cloud & rays mark
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M17.2 17.4H6.3C4.48 17.4 3 15.93 3 14.11C3 12.43 4.25 11.05 5.88 10.85C6.45 7.98 8.98 5.8 12.02 5.8C15.22 5.8 17.85 8.21 18.23 11.31C19.83 11.58 21.05 12.97 21.05 14.64C21.05 16.17 19.33 17.4 17.2 17.4Z"
            fill="#F6821F"
          />
          <path d="M18.6 17.4H21.4L20.1 14.4L18.6 17.4Z" fill="#FBAD41" />
        </svg>
      );

    case "STRIPE":
      // Stripe indigo rounded square + S lettermark
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="2" y="2" width="20" height="20" rx="5" fill="#635BFF" />
          <path
            d="M11.6 9.85C11.6 9.15 12.18 8.88 13.12 8.88C14.48 8.88 16.18 9.29 17.52 10.02V5.95C16.05 5.36 14.6 5.12 13.12 5.12C9.52 5.12 7.12 7 7.12 10.14C7.12 15.05 13.86 14.26 13.86 16.38C13.86 17.21 13.14 17.48 12.13 17.48C10.63 17.48 8.72 16.86 7.21 16.02V20.15C8.88 20.87 10.57 21.18 12.13 21.18C15.82 21.18 18.36 19.36 18.36 16.17C18.35 10.88 11.6 11.82 11.6 9.85Z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case "POSTHOG":
      // PostHog signature dark silhouette + colorful data accent
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M5 18V8.5L8.2 10.2L11.2 5.5L14.3 9.2L18.5 6.8V18H5Z"
            fill="#1D4AFF"
          />
          <path d="M5 18H18.5L15.8 11.5L11.2 14.5L7.5 11.5L5 18Z" fill="#F54E00" />
          <path d="M5 18H18.5V15.5H5V18Z" fill="#111827" />
        </svg>
      );

    case "AWS_S3":
      // AWS S3 signature orange storage bucket mark
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M5.5 6.5L12 3.8L18.5 6.5V17.5L12 20.2L5.5 17.5V6.5Z" fill="#E25444" />
          <path d="M12 3.8L18.5 6.5V17.5L12 20.2V3.8Z" fill="#7B1D13" fillOpacity="0.28" />
          <ellipse cx="12" cy="6.8" rx="6.5" ry="2.2" fill="#F58536" />
          <ellipse cx="12" cy="6.8" rx="4.2" ry="1.2" fill="#FFFFFF" fillOpacity="0.3" />
        </svg>
      );

    default:
      return <Webhook width={size} height={size} className="text-[var(--uv-ink-soft)]" />;
  }
}
