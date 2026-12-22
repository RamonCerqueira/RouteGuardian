import { NextRequest, NextResponse } from 'next/server';
import { verifyAccessToken } from '@/lib/jwt';
import { getAIStatus } from '@/lib/ai';

export async function GET(req: NextRequest) {
  const token = req.cookies.get('accessToken')?.value;
  if (!token || !verifyAccessToken(token)) {
    return NextResponse.json({ success: false, message: 'Não autorizado.' }, { status: 401 });
  }

  const status = await getAIStatus();
  return NextResponse.json({ success: true, ...status });
}
