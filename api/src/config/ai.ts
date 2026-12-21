// A IA roda em modo fake por padrão (sem chave); `AI_MODE=openai` liga a chamada real.
export const aiConfig = {
  mode: process.env.AI_MODE === 'openai' ? 'openai' : 'fake',
  openaiApiKey: process.env.OPENAI_API_KEY,
}
