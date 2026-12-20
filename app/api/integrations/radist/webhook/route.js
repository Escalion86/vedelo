import { NextResponse } from 'next/server'
import dbConnect from '@server/dbConnect'
import { receiveRadist } from '@server/radistMessages'

// Подписка привязана к одному источнику. Доверять tenantId из тела или из URL нельзя.
export async function POST(req) {
  const secret = req.headers.get('X-Radist-Webhook-Secret') || ''
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret))
    return NextResponse.json({ ok: false }, { status: 401 })
  if (Number(req.headers.get('content-length')) > 1024 * 1024)
    return NextResponse.json({ ok: false }, { status: 413 })
  const body = await req.json().catch(() => null)
  if (!body) return NextResponse.json({ ok: false }, { status: 400 })
  try {
    await dbConnect()
    await receiveRadist(secret, body)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return NextResponse.json(
      { ok: false },
      { status: error?.status === 401 ? 401 : 503 }
    )
  }
}
