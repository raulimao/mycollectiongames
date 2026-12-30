import { appStore } from '../store.js'
import { FeedbackService } from '../../services/api.js'
import { escapeHtml } from '../../utils/sanitize.js'
import {
    FEEDBACK_MAX_LENGTH,
    validateFeedbackInput,
    buildFeedbackPayload,
    getFeedbackCooldownRemaining,
} from '../../utils/feedback.js'
import { createModalFocusManager } from '../../utils/uiHelpers.js'

export const modalFocusManager = createModalFocusManager()

export const getBadgeClass = (status) => {
    const map = {
        Vendido: 'bg-sold',
        Jogando: 'bg-playing',
        Platinado: 'bg-plat',
        'Jogo Zerado': 'bg-plat',
        Backlog: 'bg-backlog',
        Desejado: 'bg-wishlist',
        'À venda': 'bg-sold',
    }
    return map[status] || 'bg-backlog'
}

export const showToast = (msg, type = 'success') => {
    const toastContainer = document.getElementById('toastContainer')
    if (!toastContainer) return
    const safeType = ['success', 'info', 'error', 'warning'].includes(type) ? type : 'info'
    const iconName =
        safeType === 'success' ? 'circle-check' : safeType === 'info' ? 'circle-info' : 'triangle-exclamation'
    const el = document.createElement('div')
    el.className = `toast ${safeType}`
    el.innerHTML = `<i class="fa-solid fa-${iconName}"></i> ${escapeHtml(msg)}`
    toastContainer.appendChild(el)
    setTimeout(() => {
        el.style.opacity = '0'
        setTimeout(() => el.remove(), 300)
    }, 3000)
}

export const toggleModal = (show) => {
    const modal = document.getElementById('gameModal')
    if (!modal) return
    if (show) {
        modal.classList.remove('hidden')
        modalFocusManager.rememberAndFocus(modal, '#inputGameName, .close-btn')
    } else {
        modal.classList.add('hidden')
        modalFocusManager.restoreFocus(modal)
    }
}

let lastFeedbackSentAt = 0

export const openFeedbackModal = () => {
    const state = appStore.get()
    if (!state.user) {
        showToast('Faça login para enviar feedback.', 'error')
        return
    }

    let modal = document.getElementById('feedbackModal')
    if (!modal) {
        modal = document.createElement('div')
        modal.id = 'feedbackModal'
        modal.className = 'modal-overlay modal-bottom-sheet hidden'
        modal.setAttribute('role', 'dialog')
        modal.setAttribute('aria-modal', 'true')
        modal.setAttribute('aria-label', 'Enviar Feedback')
        modal.style.zIndex = '4020'
        modal.innerHTML = `
            <div class="modal-content glass-panel feedback-modal-content">
                <div class="feedback-modal-header">
                    <h3><i class="fa-solid fa-comment-dots"></i> Enviar Feedback</h3>
                    <button type="button" id="btnFeedbackClose" class="close-btn" aria-label="Fechar">&times;</button>
                </div>
                <p class="feedback-modal-subtitle">Encontrou um bug ou tem uma ideia para o GameVault? Conte para nós.</p>
                <div class="feedback-field">
                    <label for="feedbackCategory">Categoria</label>
                    <select id="feedbackCategory" class="search-input">
                        <option value="bug">Bug / Erro</option>
                        <option value="sugestao">Sugestão de Melhoria</option>
                        <option value="outro">Outro</option>
                    </select>
                </div>
                <div class="feedback-field">
                    <div class="feedback-label-row">
                        <label for="feedbackMessage">Mensagem</label>
                        <span id="feedbackCharCount" class="feedback-counter">0 / ${FEEDBACK_MAX_LENGTH}</span>
                    </div>
                    <textarea id="feedbackMessage" class="search-input feedback-textarea" maxlength="${FEEDBACK_MAX_LENGTH}" rows="5" placeholder="Descreva o problema ou sugestão com detalhes..."></textarea>
                </div>
                <div class="feedback-actions">
                    <button type="button" class="btn-secondary" id="btnFeedbackCancel">CANCELAR</button>
                    <button type="button" class="btn-primary" id="btnFeedbackSubmit">ENVIAR</button>
                </div>
            </div>
        `
        document.body.appendChild(modal)

        const categoryEl = modal.querySelector('#feedbackCategory')
        const messageEl = modal.querySelector('#feedbackMessage')
        const counterEl = modal.querySelector('#feedbackCharCount')
        const btnClose = modal.querySelector('#btnFeedbackClose')
        const btnCancel = modal.querySelector('#btnFeedbackCancel')
        const btnSubmit = modal.querySelector('#btnFeedbackSubmit')

        const closeModal = () => {
            modal.classList.add('hidden')
            modalFocusManager.restoreFocus(modal)
        }

        const updateCounter = () => {
            const len = (messageEl.value || '').length
            counterEl.textContent = `${len} / ${FEEDBACK_MAX_LENGTH}`
        }

        messageEl.addEventListener('input', updateCounter)
        btnClose.addEventListener('click', closeModal)
        btnCancel.addEventListener('click', closeModal)
        modal.addEventListener('click', (event) => {
            if (event.target === modal) closeModal()
        })

        btnSubmit.addEventListener('click', async () => {
            const current = appStore.get()
            if (!current.user) {
                showToast('Faça login para enviar feedback.', 'error')
                return
            }

            const remainingMs = getFeedbackCooldownRemaining(lastFeedbackSentAt)
            if (remainingMs > 0) {
                const secs = Math.ceil(remainingMs / 1000)
                showToast(`Aguarde ${secs}s antes de enviar outro feedback.`, 'warning')
                return
            }

            const validation = validateFeedbackInput({
                category: categoryEl.value,
                message: messageEl.value,
            })
            if (!validation.valid) {
                showToast(validation.error, 'error')
                messageEl.focus()
                return
            }

            btnSubmit.disabled = true
            btnSubmit.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>'

            try {
                const nickname =
                    current.userProfile?.nickname ||
                    current.sharedProfileName ||
                    current.user?.user_metadata?.nickname ||
                    ''
                const payload = buildFeedbackPayload({
                    userId: current.user.id,
                    userNickname: nickname,
                    category: validation.category,
                    message: validation.message,
                    pageContext: `${window.location.pathname || '/'}?tab=${current.filter || 'collection'}`,
                    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
                })

                await FeedbackService.submitFeedback(payload)
                lastFeedbackSentAt = Date.now()
                messageEl.value = ''
                categoryEl.value = 'bug'
                updateCounter()
                closeModal()
                showToast('Obrigado! Seu feedback foi enviado com sucesso.', 'success')
            } catch (err) {
                console.error('Erro ao submeter feedback:', err)
                showToast('Não foi possível enviar o feedback agora. Tente novamente.', 'error')
            } finally {
                btnSubmit.disabled = false
                btnSubmit.textContent = 'ENVIAR'
            }
        })
    }

    const messageEl = modal.querySelector('#feedbackMessage')
    const counterEl = modal.querySelector('#feedbackCharCount')
    if (messageEl && counterEl) {
        counterEl.textContent = `${(messageEl.value || '').length} / ${FEEDBACK_MAX_LENGTH}`
    }

    modal.classList.remove('hidden')
    modalFocusManager.rememberAndFocus(modal, '#feedbackMessage, .close-btn')
}

window.openFeedbackModal = openFeedbackModal
