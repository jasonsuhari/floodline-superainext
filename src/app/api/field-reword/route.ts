import { NextRequest, NextResponse } from 'next/server'
import { createOpenAIResponse, getOpenAIOutputText, getOpenAITextModel } from '@/lib/openaiResponses'

export async function POST(req: NextRequest) {
  const { fieldLabel, currentValue, instruction }: {
    fieldLabel: string
    currentValue: string
    instruction: string
  } = await req.json()

  const system = `You are a brief copywriter for an OOH advertising platform. Reword a single field value based on the user's instruction.
Respond ONLY with valid JSON: {"newValue": "..."}
Keep the same meaning and approximate length unless told otherwise. Be concrete and direct.`

  const userMessage = `Field: ${fieldLabel}
Current value: ${currentValue || '(empty)'}
Instruction: ${instruction}`

  try {
    const json = await createOpenAIResponse({
      model: getOpenAITextModel('OPENAI_FIELD_REWORD_MODEL'),
      maxOutputTokens: 256,
      instructions: system,
      messages: [{ role: 'user', content: userMessage }],
    })

    const text = getOpenAIOutputText(json)
    const match = text.match(/\{[\s\S]*\}/)
    if (!match) return NextResponse.json({ error: 'No JSON in response' }, { status: 500 })

    const parsed = JSON.parse(match[0])
    return NextResponse.json({ newValue: parsed.newValue })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    )
  }
}
