import { connection } from "next/server";
import bf from "../../../../data/baskets.json";
import { hasFundamentalDataset } from "@/server/dataset";
import { isPrivyServerConfigured, isPrivySignerConfigured } from "@/server/privy";

export async function GET() {
  await connection();
  return Response.json(
    {
      ok: true,
      snapshot: bf.snapshot,
      datasetReady: hasFundamentalDataset(),
      coingeckoConfigured: Boolean(process.env.COINGECKO_API_KEY),
      privyConfigured: isPrivyServerConfigured(),
      signerConfigured: isPrivySignerConfigured(),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
