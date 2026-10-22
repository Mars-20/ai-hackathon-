import { NextResponse } from "next/server";

import spec from "../openapi.json";

export const dynamic = "force-dynamic";

/** GET /api/public/openapi - serves the OpenAPI 3.0 document (Req 4.3). */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json(spec);
}
