import type { ConnectorType } from "@unvector/shared";
import { Webhook } from "lucide-react";
import cloudflareLogo from "../off-logo/cloudflare.png";
import hubspotLogo from "../off-logo/hubspot.png";
import posthogLogo from "../off-logo/posthog.png";
import s3Logo from "../off-logo/s3.png";
import stripeLogo from "../off-logo/stripe.png";
import supabaseLogo from "../off-logo/supabase.png";
import upstashLogo from "../off-logo/upstash.png";

interface ConnectorLogoProps {
  type: ConnectorType;
  size?: number;
}

/** Official brand logos from src/off-logo + SVG marks */
export function ConnectorLogo({ type, size = 22 }: ConnectorLogoProps) {
  switch (type) {
    case "POSTGRES":
    case "SUPABASE_STORAGE":
      return (
        <img
          src={supabaseLogo}
          alt=""
          width={size}
          height={size}
          className="shrink-0 object-contain"
        />
      );

    case "UPSTASH_VECTOR":
      return (
        <img
          src={upstashLogo}
          alt=""
          width={size}
          height={size}
          className="shrink-0 object-contain"
        />
      );

    case "HUBSPOT_CRM":
      return (
        <img
          src={hubspotLogo}
          alt=""
          width={size}
          height={size}
          className="shrink-0 object-contain"
        />
      );

    case "R2_LOGS":
      return (
        <img
          src={cloudflareLogo}
          alt=""
          width={size}
          height={size}
          className="shrink-0 object-contain"
        />
      );

    case "STRIPE":
      return (
        <img
          src={stripeLogo}
          alt=""
          width={size}
          height={size}
          className="shrink-0 object-contain"
        />
      );

    case "POSTHOG":
      return (
        <img
          src={posthogLogo}
          alt=""
          width={size}
          height={size}
          className="shrink-0 object-contain"
        />
      );

    case "AWS_S3":
      return (
        <img
          src={s3Logo}
          alt=""
          width={size}
          height={size}
          className="shrink-0 object-contain"
        />
      );

    default:
      return <Webhook width={size} height={size} className="text-[var(--uv-ink-soft)]" />;
  }
}
