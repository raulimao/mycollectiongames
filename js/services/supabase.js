// CORREÇÃO: Acessa o Supabase Global (injetado via script tag no index.html)
if (!window.supabase) {
    console.error('❌ CRITICAL: Supabase client script not loaded from CDN!')
    alert('Erro crítico: Supabase não carregou. Verifique sua conexão ou bloqueadores de anúncio.')
    throw new Error('Supabase SDK not found')
}
const { createClient } = window.supabase

// Configurações do Projeto
const SUPABASE_URL = 'https://hyeeclvizibfzeemiqle.supabase.co'
const SUPABASE_KEY =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imh5ZWVjbHZpemliZnplZW1pcWxlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjQ0OTQ5NDIsImV4cCI6MjA4MDA3MDk0Mn0.kE0BV4RAZweE4On2sQ3kaQWBcwa8eCcBdnwh__zDtlY'

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY)

export const AuthService = {
    async signInGoogle() {
        try {
            const redirectTo = `${window.location.origin}${window.location.pathname}`
            console.log('🔐 [Auth] Iniciando OAuth para:', redirectTo)

            const { error } = await supabase.auth.signInWithOAuth({
                provider: 'google',
                options: {
                    redirectTo: redirectTo,
                    queryParams: { access_type: 'offline' },
                },
            })

            if (error) throw error
        } catch (error) {
            console.error('❌ [Auth Error]', error)
            alert('Erro ao iniciar login: ' + error.message)
        }
    },

    async signOut() {
        const { error } = await supabase.auth.signOut()
        if (error) throw error
        // localStorage.clear(); // Removed to preserve Blockchain
        window.location.reload()
    },
}
