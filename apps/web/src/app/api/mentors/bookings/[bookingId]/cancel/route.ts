import { NextResponse } from "next/server";
import { getRequestUserClient } from "@/lib/supabase/server";
import { mentorRpcError, requestIdSchema } from "@/lib/mentors/contracts";
import { publicError } from "@/lib/mentors/queries";

type Context = { params: Promise<{ bookingId: string }> };

export async function POST(request: Request, context: Context) {
  const client = await getRequestUserClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return NextResponse.json(publicError(401, "UNAUTHORIZED", "Authentication required"), { status: 401 });
  const { bookingId } = await context.params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json(publicError(400, "INVALID_JSON", "The request body must be valid JSON"), { status: 400 }); }
  const parsed = requestIdSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json(publicError(400, "INVALID_REQUEST", "A valid request identifier is required"), { status: 400 });
  const { data, error } = await client.rpc("cancel_mentor_booking", { p_booking_id: bookingId, p_request_id: parsed.data.request_id });
  if (error) {
    const mapped = mentorRpcError(error);
    return NextResponse.json(publicError(mapped.status, mapped.code, mapped.message), { status: mapped.status });
  }
  return NextResponse.json({ booking: data });
}
