import {
  Document,
  Page,
  renderToBuffer,
  StyleSheet,
  Text,
  View,
} from "@react-pdf/renderer";
import type { JobSnapshot } from "../engine/ledger-store.js";

const styles = StyleSheet.create({
  page: {
    padding: 40,
    backgroundColor: "#FAF9F6",
    color: "#141619",
    fontFamily: "Helvetica",
    fontSize: 10,
  },
  header: {
    borderBottomWidth: 1,
    borderBottomColor: "#D8D4C8",
    paddingBottom: 14,
    marginBottom: 18,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
  },
  brand: {
    fontSize: 18,
    fontFamily: "Helvetica-Bold",
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 10,
    color: "#525866",
  },
  badge: {
    backgroundColor: "#E3F2EA",
    color: "#1B6B46",
    paddingHorizontal: 10,
    paddingVertical: 4,
    fontSize: 9,
    fontFamily: "Helvetica-Bold",
  },
  sectionTitle: {
    fontSize: 11,
    fontFamily: "Helvetica-Bold",
    marginTop: 14,
    marginBottom: 8,
    color: "#141619",
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  box: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E2DFD7",
    padding: 12,
    marginBottom: 12,
  },
  kvRow: {
    flexDirection: "row",
    marginBottom: 5,
  },
  kvLabel: {
    width: 145,
    fontFamily: "Helvetica-Bold",
    fontSize: 9,
    color: "#6B7280",
  },
  kvVal: {
    flex: 1,
    fontFamily: "Courier",
    fontSize: 8.5,
    color: "#111827",
  },
  tableHeader: {
    flexDirection: "row",
    backgroundColor: "#F3F1EA",
    borderBottomWidth: 1,
    borderBottomColor: "#D8D4C8",
    paddingVertical: 6,
    paddingHorizontal: 8,
    fontFamily: "Helvetica-Bold",
    fontSize: 8.5,
    color: "#4B5563",
  },
  tableRow: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: "#ECEAE2",
    paddingVertical: 6,
    paddingHorizontal: 8,
    fontSize: 9,
  },
  colStore: { width: "22%" },
  colEntity: { width: "28%" },
  colAction: { width: "25%" },
  colStatus: { width: "25%", fontFamily: "Helvetica-Bold" },
  footer: {
    marginTop: 22,
    borderTopWidth: 1,
    borderTopColor: "#D8D4C8",
    paddingTop: 10,
    fontSize: 8.5,
    color: "#6B7280",
    lineHeight: 1.4,
  },
});

function CertificateDocument({ snapshot }: { snapshot: JobSnapshot }) {
  const { job, nodes, traces, receipt } = snapshot;

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <View>
            <Text style={styles.brand}>UnVector</Text>
            <Text style={styles.subtitle}>
              Compliance Audit Certificate — Verified Data Erasure
            </Text>
          </View>
          <Text style={styles.badge}>CERTIFIED · ZERO-PII</Text>
        </View>

        <Text style={styles.sectionTitle}>Subject & Cryptographic Proof</Text>
        <View style={styles.box}>
          <View style={styles.kvRow}>
            <Text style={styles.kvLabel}>JOB ID</Text>
            <Text style={styles.kvVal}>{job.id}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={styles.kvLabel}>SUBJECT HASH</Text>
            <Text style={styles.kvVal}>{job.subjectHash}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={styles.kvLabel}>IDENTIFIER TYPE</Text>
            <Text style={styles.kvVal}>{job.identifierType}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={styles.kvLabel}>JURISDICTION</Text>
            <Text style={styles.kvVal}>{job.jurisdiction}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={styles.kvLabel}>MERKLE TRACE ROOT</Text>
            <Text style={styles.kvVal}>{receipt?.merkleRoot ?? "N/A"}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={styles.kvLabel}>ED25519 SIGNATURE</Text>
            <Text style={styles.kvVal}>
              {receipt?.signatureEd25519 ?? "N/A"}
            </Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={styles.kvLabel}>SIGNING KEY ID</Text>
            <Text style={styles.kvVal}>{receipt?.publicKeyId ?? "N/A"}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={styles.kvLabel}>ISSUED AT (UTC)</Text>
            <Text style={styles.kvVal}>{receipt?.issuedAt ?? job.updatedAt}</Text>
          </View>
        </View>

        <Text style={styles.sectionTitle}>
          Verified Store Outcomes ({nodes.length} Targets)
        </Text>
        <View style={styles.box}>
          <View style={styles.tableHeader}>
            <Text style={styles.colStore}>STORE</Text>
            <Text style={styles.colEntity}>ENTITY</Text>
            <Text style={styles.colAction}>POLICY ACTION</Text>
            <Text style={styles.colStatus}>STATUS</Text>
          </View>
          {nodes.map((node) => (
            <View key={node.id} style={styles.tableRow}>
              <Text style={styles.colStore}>{node.storeType}</Text>
              <Text style={styles.colEntity}>{node.entityName}</Text>
              <Text style={styles.colAction}>{node.policyAction}</Text>
              <Text style={styles.colStatus}>{node.status}</Text>
            </View>
          ))}
        </View>

        <Text style={styles.sectionTitle}>Audit Trail Summary</Text>
        <View style={styles.box}>
          <Text>
            {`Recorded ${traces.length} hash-chained agent trace events across Discovery (read-only), Policy Gatekeeper, Scoped Executors, and Adversarial Verification. Raw personal identifiers were discarded in memory prior to ledger persistence.`}
          </Text>
        </View>

        <Text style={styles.footer}>
          Verification Note: Auditors can verify this certificate offline using
          the Ed25519 public key and SHA-256 trace chain in the exported JSON
          proof bundle, or recompute the HMAC-SHA256 subject correlation key on
          demand without storing personal data.
        </Text>
      </Page>
    </Document>
  );
}

export async function renderCertificatePdf(
  snapshot: JobSnapshot
): Promise<Buffer> {
  return renderToBuffer(<CertificateDocument snapshot={snapshot} />);
}
