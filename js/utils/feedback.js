/**
 * Validação pura, construção de payload e controle de cooldown anti-spam
 * para o canal nativo de feedback comunitário (`public.community_feedback`).
 */

export const FEEDBACK_CATEGORIES = ['bug', 'sugestao', 'outro']
export const FEEDBACK_MIN_LENGTH = 5
export const FEEDBACK_MAX_LENGTH = 1000
export const FEEDBACK_COOLDOWN_MS = 30000

const MAX_NICKNAME_LENGTH = 80
const MAX_PAGE_CONTEXT_LENGTH = 200
const MAX_USER_AGENT_LENGTH = 300

const truncateText = (value, maxLen) => String(value || '').trim().slice(0, maxLen)

export function validateFeedbackInput({ category, message } = {}) {
    const cleanCategory = String(category || '').trim().toLowerCase()
    if (!FEEDBACK_CATEGORIES.includes(cleanCategory)) {
        return {
            valid: false,
            category: cleanCategory,
            message: '',
            error: 'Selecione uma categoria válida (Bug, Sugestão ou Outro).',
        }
    }

    const cleanMessage = String(message || '').trim()
    if (cleanMessage.length < FEEDBACK_MIN_LENGTH) {
        return {
            valid: false,
            category: cleanCategory,
            message: cleanMessage,
            error: `Escreva pelo menos ${FEEDBACK_MIN_LENGTH} caracteres na sua mensagem.`,
        }
    }

    if (cleanMessage.length > FEEDBACK_MAX_LENGTH) {
        return {
            valid: false,
            category: cleanCategory,
            message: cleanMessage,
            error: `A mensagem não pode ultrapassar ${FEEDBACK_MAX_LENGTH} caracteres.`,
        }
    }

    return {
        valid: true,
        category: cleanCategory,
        message: cleanMessage,
        error: null,
    }
}

export function buildFeedbackPayload({
    userId,
    userNickname = '',
    category = 'bug',
    message = '',
    pageContext = '',
    userAgent = '',
} = {}) {
    const validated = validateFeedbackInput({ category, message })
    return {
        user_id: String(userId || '').trim(),
        user_nickname: truncateText(userNickname, MAX_NICKNAME_LENGTH),
        category: validated.valid ? validated.category : 'outro',
        message: truncateText(validated.message || message, FEEDBACK_MAX_LENGTH),
        page_context: truncateText(pageContext, MAX_PAGE_CONTEXT_LENGTH),
        user_agent: truncateText(userAgent, MAX_USER_AGENT_LENGTH),
        status: 'novo',
    }
}

export function getFeedbackCooldownRemaining(
    lastSentAt = 0,
    now = Date.now(),
    cooldownMs = FEEDBACK_COOLDOWN_MS
) {
    if (!lastSentAt || lastSentAt <= 0) return 0
    const elapsed = now - lastSentAt
    if (elapsed >= cooldownMs) return 0
    return Math.max(0, cooldownMs - elapsed)
}
