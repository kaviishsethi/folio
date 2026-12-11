import { connection } from "next/server";
import bf from "../../../../data/baskets.json";
import { hasFundamentalDataset } from "@/server/dataset";
import { isPrivyServerConfigured, isPrivySignerConfigured } from "@/server/privy";

export async function GET() {
  await connection();
  const datasetReady = hasFundamentalDataset();
  return Response.json(
    {
      ok: datasetReady,
      snapshot: bf.snapshot,
      datasetReady,
      coingeckoConfigured: Boolean(process.env.COINGECKO_API_KEY),
      privyConfigured: isPrivyServerConfigured(),
      signerConfigured: isPrivySignerConfigured(),
    },
    { status: datasetReady ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
