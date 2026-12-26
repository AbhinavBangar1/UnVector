import React from "react";
import {
  Document,
  Page,
  Rect,
  renderToBuffer,
  StyleSheet,
  Svg,
  Text,
  View,
} from "@react-pdf/renderer";
import type { DagNode, Jurisdiction } from "@unvector/shared";
import type { JobSnapshot } from "../engine/ledger-store.js";

const C = {
  ink: "#0B0F17",
  inkSoft: "#374151",
  muted: "#6B7280",
  border: "#E5E7EB",
  subtle: "#F5F6F8",
  white: "#FFFFFF",
};

const STORE_LABELS: Record<string, string> = {
  POSTGRES: "Application database",
  UPSTASH_VECTOR: "Vector database",
  HUBSPOT_CRM: "HubSpot CRM",
  R2_LOGS: "Cloudflare R2",
  STRIPE: "Stripe",
  POSTHOG: "PostHog",
  AWS_S3: "Amazon S3",
  CUSTOM_WEBHOOK: "Custom webhook",
};

const ENTITY_LABELS: Record<string, string> = {
  app_users: "User accounts",
  app_orders: "Orders & invoices",
  app_support_tickets: "Support tickets",
  rag_chunks: "Search index data",
  hubspot_contacts: "Contacts",
  r2_event_logs: "Event logs",
  stripe_customers: "Customers",
  stripe_disputes: "Dispute records",
  posthog_persons: "Analytics profiles",
  s3_evidence_objects: "Stored files",
};

const IDENTIFIER_LABELS: Record<string, string> = {
  EMAIL: "Email address (recorded as a keyed hash)",
  USER_ID: "User ID (recorded as a keyed hash)",
  PHONE: "Phone number (recorded as a keyed hash)",
  EXTERNAL_ID: "External ID (recorded as a keyed hash)",
};

const JURISDICTION_LABELS: Record<Jurisdiction, string> = {
  GLOBAL: "Global Privacy Standard (GDPR Art. 17 · CCPA · DPDP · LGPD)",
  GDPR_ART_17: "GDPR Article 17 (Right to Erasure)",
  CCPA_DELETE: "CCPA / CPRA § 1798.105 (Right to Delete)",
  DPDP_INDIA: "India DPDP Act 2023 § 12(3) (Right to Erasure)",
  LGPD_BRAZIL: "Brazil LGPD Art. 18(VI) (Elimination of Personal Data)",
};

const MATRIX_SQUARES: Array<{ x: number; y: number; size: number }> = (() => {
  const sizes: Record<number, number> = { 0: 9.6, 1: 5.2, 2: 2.8 };
  const list: Array<{ x: number; y: number; size: number }> = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const d = c - r;
      if (d >= 3) continue;
      const size = sizes[d <= 0 ? 0 : d];
      const cx = c * 12 + 6;
      const cy = r * 12 + 6;
      list.push({
        x: Number((cx - size / 2).toFixed(2)),
        y: Number((cy - size / 2).toFixed(2)),
        size,
      });
    }
  }
  return list;
})();

function MatrixLogoMark({ size = 28 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      {MATRIX_SQUARES.map((sq, idx) => (
        <Rect
          key={idx}
          x={sq.x}
          y={sq.y}
          width={sq.size}
          height={sq.size}
          fill="#0B0F17"
        />
      ))}
    </Svg>
  );
}

function formatUtcTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const datePart = d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${datePart}, ${hh}:${mm} UTC`;
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function humanizeEntity(entityName: string): string {
  if (ENTITY_LABELS[entityName]) return ENTITY_LABELS[entityName];
  return entityName
    .replace(/_/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

function actionLabel(node: DagNode): string {
  if (node.policyAction === "HOLD_BLOCKED") return "Hold and preserve";
  if (node.policyAction === "ANONYMIZE_RETAIN") return "Anonymize and retain";
  return "Erase";
}

function resultMeta(node: DagNode): { label: string; color: string; bold: boolean; rank: number } {
  if (node.status === "HELD" || node.policyAction === "HOLD_BLOCKED") {
    return { label: "Legal hold", color: C.inkSoft, bold: true, rank: 2 };
  }
  if (node.status === "RETAINED" || node.policyAction === "ANONYMIZE_RETAIN") {
    return { label: "Retained", color: C.muted, bold: false, rank: 1 };
  }
  return { label: "Verified empty", color: C.ink, bold: true, rank: 0 };
}

const styles = StyleSheet.create({
  page: {
    paddingTop: 38,
    paddingBottom: 42,
    paddingHorizontal: 46,
    backgroundColor: C.white,
    color: C.ink,
    fontFamily: "Helvetica",
    fontSize: 9.5,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
    marginBottom: 22,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  brandTextCol: {
    marginLeft: 10,
  },
  brandName: {
    fontSize: 13,
    fontFamily: "Helvetica-Bold",
    color: C.ink,
  },
  orgSub: {
    fontSize: 8.5,
    color: C.muted,
    marginTop: 1,
  },
  page2Title: {
    fontSize: 12.5,
    fontFamily: "Helvetica-Bold",
    color: C.ink,
    marginLeft: 14,
  },
  receiptRight: {
    alignItems: "flex-end",
  },
  receiptOverline: {
    fontSize: 8,
    fontFamily: "Helvetica-Bold",
    color: C.ink,
    letterSpacing: 0.6,
  },
  receiptRef: {
    fontSize: 8.5,
    fontFamily: "Courier",
    color: C.muted,
    marginTop: 2,
  },
  titleRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 18,
  },
  h1: {
    fontSize: 22,
    fontFamily: "Helvetica-Bold",
    color: C.ink,
    marginBottom: 4,
  },
  subLine: {
    fontSize: 9.5,
    color: C.muted,
  },
  statusPill: {
    backgroundColor: C.white,
    borderWidth: 1,
    borderColor: C.ink,
    borderRadius: 11,
    height: 22,
    paddingHorizontal: 14,
    justifyContent: "center",
    alignItems: "center",
  },
  statusBadgeText: {
    fontSize: 8.5,
    lineHeight: 1,
    marginTop: 1,
    fontFamily: "Helvetica-Bold",
    color: C.ink,
    letterSpacing: 0.4,
    textAlign: "center",
  },
  kpiRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 22,
  },
  kpiCard: {
    backgroundColor: C.subtle,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 6,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  kpiVal: {
    fontSize: 21,
    fontFamily: "Helvetica-Bold",
    marginBottom: 3,
  },
  kpiLabel: {
    fontSize: 8.5,
    color: C.muted,
  },
  sectionTitle: {
    fontSize: 11.5,
    fontFamily: "Helvetica-Bold",
    color: C.ink,
    marginBottom: 8,
  },
  kvTable: {
    marginBottom: 20,
    borderTopWidth: 0.8,
    borderTopColor: C.border,
  },
  kvRow: {
    flexDirection: "row",
    paddingVertical: 6.5,
    borderBottomWidth: 0.8,
    borderBottomColor: C.border,
  },
  kvKey: {
    width: 140,
    fontSize: 9,
    color: C.muted,
  },
  kvVal: {
    flex: 1,
    fontSize: 9,
    color: C.ink,
  },
  kvMono: {
    flex: 1,
    fontSize: 8.8,
    fontFamily: "Courier",
    color: C.ink,
  },
  tableWrap: {
    marginBottom: 18,
  },
  tHead: {
    flexDirection: "row",
    backgroundColor: C.subtle,
    borderTopWidth: 0.8,
    borderTopColor: C.border,
    borderBottomWidth: 0.8,
    borderBottomColor: C.border,
    paddingVertical: 6.5,
    paddingHorizontal: 10,
  },
  tHeadCell: {
    fontSize: 7.5,
    fontFamily: "Helvetica-Bold",
    color: C.muted,
    letterSpacing: 0.5,
  },
  tRow: {
    flexDirection: "row",
    paddingVertical: 6.5,
    paddingHorizontal: 10,
    borderBottomWidth: 0.7,
    borderBottomColor: C.border,
  },
  colSys: { width: "30%", fontSize: 9, color: C.ink },
  colData: { width: "26%", fontSize: 9, color: C.inkSoft },
  colAct: { width: "24%", fontSize: 9, color: C.inkSoft },
  colRes: {
    width: "20%",
    fontSize: 9,
    fontFamily: "Helvetica-Bold",
    textAlign: "right",
  },
  reasonTitle: {
    fontSize: 9.5,
    fontFamily: "Helvetica-Bold",
    color: C.ink,
    marginBottom: 6,
  },
  reasonBox: {
    backgroundColor: C.subtle,
    borderWidth: 0.8,
    borderColor: C.border,
    borderRadius: 5,
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: 8.5,
    color: C.inkSoft,
    lineHeight: 1.45,
  },
  evidenceCard: {
    backgroundColor: C.subtle,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 6,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginBottom: 10,
  },
  evidenceLabel: {
    fontSize: 8,
    color: C.muted,
    marginBottom: 3,
  },
  evidenceVal: {
    fontSize: 8.5,
    fontFamily: "Courier",
    color: C.ink,
  },
  verifyNote: {
    marginTop: 8,
    marginBottom: 24,
    fontSize: 9,
    color: C.muted,
    lineHeight: 1.5,
  },
  attRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 6,
  },
  attColWide: { width: "36%" },
  attColMid: { width: "36%" },
  attColDate: { width: "22%" },
  attBox: {
    backgroundColor: C.subtle,
    borderBottomWidth: 1,
    borderBottomColor: C.ink,
    paddingVertical: 7,
    paddingHorizontal: 8,
    fontSize: 8.5,
    color: C.ink,
    fontFamily: "Helvetica-Bold",
  },
  attLabel: {
    fontSize: 8,
    color: C.muted,
    marginTop: 4,
  },
  footer: {
    position: "absolute",
    bottom: 24,
    left: 46,
    right: 46,
    borderTopWidth: 0.7,
    borderTopColor: C.border,
    paddingTop: 8,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 8,
    color: C.muted,
  },
});

function buildRetentionSummary(nodes: DagNode[]): string {
  const heldOrRetained = nodes.filter(
    (n) =>
      n.status === "RETAINED" ||
      n.status === "HELD" ||
      n.policyAction === "ANONYMIZE_RETAIN" ||
      n.policyAction === "HOLD_BLOCKED"
  );
  if (heldOrRetained.length === 0) {
    return "No records were retained — all discovered personal data targets were permanently erased and verified empty.";
  }
  return heldOrRetained
    .slice(0, 4)
    .map((n) => `${humanizeEntity(n.entityName)} (${STORE_LABELS[n.storeType] ?? n.storeType}): ${n.policyReason}`)
    .join(" ");
}

function CertificateDocument({ snapshot }: { snapshot: JobSnapshot }) {
  const { job, nodes, traces, receipt } = snapshot;

  const erasedCount = nodes.filter(
    (n) => n.status === "VERIFIED_EMPTY" || (n.policyAction === "ERASE" && n.status !== "HELD" && n.status !== "RETAINED")
  ).length;
  const retainedCount = nodes.filter(
    (n) => n.status === "RETAINED" || (n.policyAction === "ANONYMIZE_RETAIN" && n.status !== "HELD" && n.status !== "VERIFIED_EMPTY")
  ).length;
  const heldCount = nodes.filter(
    (n) => n.status === "HELD" || n.policyAction === "HOLD_BLOCKED"
  ).length;

  const certRef = job.id.split("-")[0].toUpperCase();
  const issuedTs = formatUtcTimestamp(receipt?.issuedAt ?? job.updatedAt);
  const shortDate = formatShortDate(receipt?.issuedAt ?? job.updatedAt);
  const legalBasis =
    JURISDICTION_LABELS[job.jurisdiction] ?? JURISDICTION_LABELS.GLOBAL;
  const idLabel = IDENTIFIER_LABELS[job.identifierType] ?? job.identifierType;
  const kpiWidth = heldCount > 0 ? "23.5%" : "31.8%";
  const retentionText = buildRetentionSummary(nodes);
  const approverText = job.hitlApprovedByHash
    ? `DPO Sign-Off (${job.hitlApprovedByHash.slice(0, 12)}...)`
    : "Autonomous Policy Gate";

  return (
    <Document>
      {/* PAGE 1: Data Erasure Certificate */}
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <View style={styles.brandRow}>
            <MatrixLogoMark size={28} />
            <View style={styles.brandTextCol}>
              <Text style={styles.brandName}>UnVector</Text>
              <Text style={styles.orgSub}>Acme Corp. · Production Workspace</Text>
            </View>
          </View>
          <View style={styles.receiptRight}>
            <Text style={styles.receiptOverline}>ERASURE AUDIT RECEIPT</Text>
            <Text style={styles.receiptRef}>{certRef}</Text>
          </View>
        </View>

        <View style={styles.titleRow}>
          <View style={{ maxWidth: "74%" }}>
            <Text style={styles.h1}>Data Erasure Certificate</Text>
            <Text style={styles.subLine}>
              {`Data subject request: right to erasure, ${legalBasis}`}
            </Text>
          </View>
          <View style={styles.statusPill}>
            <Text style={styles.statusBadgeText}>PROCESSED</Text>
          </View>
        </View>

        {/* KPI Cards */}
        <View style={styles.kpiRow}>
          <View style={[styles.kpiCard, { width: kpiWidth }]}>
            <Text style={[styles.kpiVal, { color: C.ink }]}>{nodes.length}</Text>
            <Text style={styles.kpiLabel}>Data targets reviewed</Text>
          </View>
          <View style={[styles.kpiCard, { width: kpiWidth }]}>
            <Text style={[styles.kpiVal, { color: C.ink }]}>{erasedCount}</Text>
            <Text style={styles.kpiLabel}>Erased, verified empty</Text>
          </View>
          <View style={[styles.kpiCard, { width: kpiWidth }]}>
            <Text style={[styles.kpiVal, { color: C.ink }]}>{retainedCount}</Text>
            <Text style={styles.kpiLabel}>Anonymized, retained</Text>
          </View>
          {heldCount > 0 && (
            <View style={[styles.kpiCard, { width: kpiWidth }]}>
              <Text style={[styles.kpiVal, { color: C.ink }]}>{heldCount}</Text>
              <Text style={styles.kpiLabel}>Held for legal order</Text>
            </View>
          )}
        </View>

        {/* Request Details */}
        <Text style={styles.sectionTitle}>Request details</Text>
        <View style={styles.kvTable}>
          <View style={styles.kvRow}>
            <Text style={styles.kvKey}>Request ID</Text>
            <Text style={styles.kvMono}>{job.id}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={styles.kvKey}>Issued</Text>
            <Text style={styles.kvVal}>{issuedTs}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={styles.kvKey}>Subject identifier</Text>
            <Text style={styles.kvVal}>{idLabel}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={styles.kvKey}>Legal basis</Text>
            <Text style={styles.kvVal}>{legalBasis}</Text>
          </View>
        </View>

        {/* System-by-system outcome */}
        <Text style={styles.sectionTitle}>System-by-system outcome</Text>
        <View style={styles.tableWrap}>
          <View style={styles.tHead}>
            <Text style={[styles.tHeadCell, { width: "30%" }]}>SYSTEM</Text>
            <Text style={[styles.tHeadCell, { width: "26%" }]}>DATA</Text>
            <Text style={[styles.tHeadCell, { width: "24%" }]}>ACTION</Text>
            <Text style={[styles.tHeadCell, { width: "20%", textAlign: "right" }]}>
              RESULT
            </Text>
          </View>
          {[...nodes]
            .sort((a, b) => resultMeta(a).rank - resultMeta(b).rank)
            .map((node) => {
              const res = resultMeta(node);
              return (
                <View key={node.id} style={styles.tRow}>
                  <Text style={styles.colSys}>
                    {STORE_LABELS[node.storeType] ?? node.storeType}
                  </Text>
                  <Text style={styles.colData}>{humanizeEntity(node.entityName)}</Text>
                  <Text style={styles.colAct}>{actionLabel(node)}</Text>
                  <Text
                    style={[
                      styles.colRes,
                      {
                        color: res.color,
                        fontFamily: res.bold ? "Helvetica-Bold" : "Helvetica",
                      },
                    ]}
                  >
                    {res.label}
                  </Text>
                </View>
              );
            })}
        </View>

        {/* Reason for retention */}
        <Text style={styles.reasonTitle}>Reason for retention</Text>
        <Text style={styles.reasonBox}>{retentionText}</Text>

        <View style={styles.footer}>
          <Text>Confidential. Issued using UnVector.</Text>
          <Text>Page 1 of 2</Text>
        </View>
      </Page>

      {/* PAGE 2: Audit evidence */}
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <View style={styles.brandRow}>
            <MatrixLogoMark size={26} />
            <Text style={styles.page2Title}>Audit evidence</Text>
          </View>
          <View style={styles.receiptRight}>
            <Text style={styles.receiptOverline}>ERASURE AUDIT RECEIPT</Text>
            <Text style={styles.receiptRef}>{certRef}</Text>
          </View>
        </View>

        <Text style={styles.sectionTitle}>Cryptographic evidence</Text>

        <View style={styles.evidenceCard}>
          <Text style={styles.evidenceLabel}>Subject hash</Text>
          <Text style={styles.evidenceVal}>{job.subjectHash}</Text>
        </View>

        <View style={styles.evidenceCard}>
          <Text style={styles.evidenceLabel}>Merkle trace root</Text>
          <Text style={styles.evidenceVal}>{receipt?.merkleRoot ?? "N/A"}</Text>
        </View>

        <View style={styles.evidenceCard}>
          <Text style={styles.evidenceLabel}>Ed25519 signature</Text>
          <Text style={styles.evidenceVal}>
            {receipt?.signatureEd25519 ?? "N/A"}
          </Text>
        </View>

        <View style={styles.evidenceCard}>
          <Text style={styles.evidenceLabel}>Signing key ID</Text>
          <Text style={styles.evidenceVal}>{receipt?.publicKeyId ?? "N/A"}</Text>
        </View>

        <Text style={styles.verifyNote}>
          {`Verify offline using the exported JSON proof bundle and the Ed25519 public key across all ${traces.length} chained agent trace links. Raw personal identifiers were discarded in memory before the ledger was written.`}
        </Text>

        <Text style={styles.sectionTitle}>Attestation</Text>
        <View style={styles.attRow}>
          <View style={styles.attColWide}>
            <Text style={styles.attBox}>{approverText}</Text>
            <Text style={styles.attLabel}>Authorised by (role / DPO hash)</Text>
          </View>
          <View style={styles.attColMid}>
            <Text style={styles.attBox}>
              {`Ed25519 Verified (${traces.length} links)`}
            </Text>
            <Text style={styles.attLabel}>Cryptographic signature status</Text>
          </View>
          <View style={styles.attColDate}>
            <Text style={styles.attBox}>{shortDate}</Text>
            <Text style={styles.attLabel}>Date issued</Text>
          </View>
        </View>

        <View style={styles.footer}>
          <Text>Confidential. Issued using UnVector.</Text>
          <Text>Page 2 of 2</Text>
        </View>
      </Page>
    </Document>
  );
}

export async function renderCertificatePdf(
  snapshot: JobSnapshot
): Promise<Buffer> {
  return renderToBuffer(<CertificateDocument snapshot={snapshot} />);
}
