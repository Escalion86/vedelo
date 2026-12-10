import { NextResponse } from 'next/server'
import { getBillingConfig } from '@server/billingConfig'

export const GET = async () =>
  NextResponse.json(
    {
      success: true,
      data: await getBillingConfig(),
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  )
