import { SAMPLE_UPLOAD_CSV } from "@/lib/shipmentUpload";

export const dynamic = "force-dynamic";

/** GET /api/shipments/template - example CSV matching the upload format (uses the synthetic network's codes). */
export async function GET() {
  return new Response(SAMPLE_UPLOAD_CSV, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="shipments_template.csv"',
    },
  });
}
