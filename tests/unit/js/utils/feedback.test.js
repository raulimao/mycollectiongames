import {
    FEEDBACK_CATEGORIES,
    FEEDBACK_COOLDOWN_MS,
    FEEDBACK_MAX_LENGTH,
    FEEDBACK_MIN_LENGTH,
    validateFeedbackInput,
    buildFeedbackPayload,
    getFeedbackCooldownRemaining,
} from '../../../../js/utils/feedback.js'

describe('feedback.js - Pure Validation, Payload & Cooldown Tests', () => {
    it('should accept only bug, sugestao, and outro categories', () => {
        expect(FEEDBACK_CATEGORIES).toEqual(['bug', 'sugestao', 'outro'])

        expect(validateFeedbackInput({ category: 'bug', message: 'Botão de filtro não abre' })).toEqual({
            valid: true,
            category: 'bug',
            message: 'Botão de filtro não abre',
            error: null,
        })
        expect(validateFeedbackInput({ category: 'sugestao', message: 'Adicionar tema claro opcional' }).valid).toBe(
            true
        )
        expect(validateFeedbackInput({ category: 'outro', message: 'Parabéns pelo projeto!' }).valid).toBe(true)

        const badCat = validateFeedbackInput({ category: 'spam', message: 'Mensagem válida aqui' })
        expect(badCat.valid).toBe(false)
        expect(badCat.error).toBeTruthy()
    })

    it('should reject empty, too short (< 5 useful chars), and too long (> 1000 chars) messages', () => {
        expect(FEEDBACK_MIN_LENGTH).toBe(5)
        expect(FEEDBACK_MAX_LENGTH).toBe(1000)

        expect(validateFeedbackInput({ category: 'bug', message: '' }).valid).toBe(false)
        expect(validateFeedbackInput({ category: 'bug', message: '    ' }).valid).toBe(false)
        expect(validateFeedbackInput({ category: 'bug', message: '  oi  ' }).valid).toBe(false)
        expect(validateFeedbackInput({ category: 'bug', message: 'abcd' }).valid).toBe(false)
        expect(validateFeedbackInput({ category: 'bug', message: 'abcde' }).valid).toBe(true)
        expect(validateFeedbackInput({ category: 'bug', message: 'a'.repeat(1000) }).valid).toBe(true)
        expect(validateFeedbackInput({ category: 'bug', message: 'a'.repeat(1001) }).valid).toBe(false)
    })

    it('should safely build payload truncating nickname (<=80), page_context (<=200), user_agent (<=300) and fixing status=novo', () => {
        const payload = buildFeedbackPayload({
            userId: 'user-123',
            userNickname: 'n'.repeat(150),
            category: 'sugestao',
            message: '   Melhorar filtro de gêneros   ',
            pageContext: 'https://gamevault.app/' + 'p'.repeat(300),
            userAgent: 'Mozilla/' + 'u'.repeat(400),
        })

        expect(payload.user_id).toBe('user-123')
        expect(payload.category).toBe('sugestao')
        expect(payload.message).toBe('Melhorar filtro de gêneros')
        expect(payload.status).toBe('novo')
        expect(payload.user_nickname.length).toBeLessThanOrEqual(80)
        expect(payload.page_context.length).toBeLessThanOrEqual(200)
        expect(payload.user_agent.length).toBeLessThanOrEqual(300)
    })

    it('should enforce 30000ms anti-spam cooldown between consecutive submissions', () => {
        expect(FEEDBACK_COOLDOWN_MS).toBe(30000)

        const t0 = 1_700_000_000_000
        expect(getFeedbackCooldownRemaining(0, t0)).toBe(0)
        expect(getFeedbackCooldownRemaining(t0, t0 + 10_000)).toBe(20_000)
        expect(getFeedbackCooldownRemaining(t0, t0 + 29_999)).toBe(1)
        expect(getFeedbackCooldownRemaining(t0, t0 + 30_000)).toBe(0)
        expect(getFeedbackCooldownRemaining(t0, t0 + 45_000)).toBe(0)
    })
})
