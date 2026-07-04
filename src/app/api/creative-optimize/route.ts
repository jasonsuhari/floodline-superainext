import { NextRequest, NextResponse } from 'next/server'
import { createCreativeOptimization } from '@/lib/creativeOptimization'
import { SceneResponseError } from '@/lib/sceneResponse'
import type { CreativeOptimizationRequest } from '@/types'

export const maxDuration = 300

export async function POST(req: NextRequest) {
  let body: CreativeOptimizationRequest
  try {
    body = await req.json() as CreativeOptimizationRequest
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  if (!body.sceneImage?.dataUrl || !body.adImage?.dataUrl || !body.brief) {
    return NextResponse.json({ error: 'Missing required fields: sceneImage, adImage, brief' }, { status: 400 })
  }

  try {
    return NextResponse.json(await createCreativeOptimization(body))
  } catch (err) {
    if (err instanceof SceneResponseError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }

    console.error('/api/creative-optimize error:', err)
    return NextResponse.json({ error: 'Creative optimization failed.' }, { status: 500 })
  }
}
