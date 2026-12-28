/**
 * Motor de Áudio gerenciado da Game TV (AudioContext lazy + suspensão ao fechar +
 * faixas Lo-Fi para MUSEU HD com fallback Web Audio em caso de erro de embed).
 */

import { tvState } from './state.js'

let sharedAudioCtx = null

export const LOFI_TRACK_IDS = [
    'DMQFL5XVhk0', 'eTCctDqWOOI', 'iDFMqKZuQII', 'bJG4uHCDDw0', 'grFfVOOPMGQ',
    'TTNXtXy4xc8', 'SbTF2ieCR0Q', 'V_MzQ4_VwGc', 'FAEpPRrqfDQ', 'Jt180Ssvn58',
    'Xsr8DFQoB8o', 'jj7BMxWYQME', 'FzssnogV_h4', 'h1uIwEzi-aw', 'IIXtf03Kg2I',
    '9O6GuYSBgvU', 'SL0Bk9Xo2Rg', 'yZFz9h_aJwY', 'zev05-o1WxU', 'txGsG6ywkQ4',
    'C6TIBXPmB-4', 'EQLxF0vNuFk', 'JF3FayXyHTw', 'GkUIOSvQHMs', 'XJKQR_RGJDk',
    'P988MY2cxVg', '7efJj3Wmm5Y', 'osnnFpiFuYw', 'i7vYuOudMuE', 'QmHlHgWXRbk',
    'kd65BtG5HBA', 'd5xpVxVtWME', 'YgCJS2o-HrU', 'v42PV9o81q0', '4C1NpJFRreA',
    '3-vCwdZ1VIE', 'ntmzuOkyyQ0', 'Xe0oQtQoRJI', 'dANjJ1fJl1s', 'Fs2yPjhkqmk',
]

export const pickNextLofiTrack = (excludeIds = new Set()) => {
    const available = LOFI_TRACK_IDS.filter((id) => !excludeIds.has(id))
    const pool = available.length > 0 ? available : LOFI_TRACK_IDS
    return pool[Math.floor(Math.random() * pool.length)]
}

export const getSharedAudioContext = () => {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext
    if (!AudioContextClass) return null
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
        sharedAudioCtx = new AudioContextClass()
    }
    if (sharedAudioCtx.state === 'suspended') {
        sharedAudioCtx.resume().catch(() => {})
    }
    return sharedAudioCtx
}

export const suspendAudio = () => {
    if (sharedAudioCtx && sharedAudioCtx.state === 'running') {
        sharedAudioCtx.suspend().catch(() => {})
    }
}

export const playStaticNoise = () => {
    if (tvState.isTVMuted) return
    try {
        const ctx = getSharedAudioContext()
        if (!ctx) return

        const bufferSize = Math.floor(ctx.sampleRate * 0.38)
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate)
        const data = buffer.getChannelData(0)
        for (let i = 0; i < bufferSize; i++) {
            data[i] = (Math.random() * 2 - 1) * 0.14
        }

        const noise = ctx.createBufferSource()
        noise.buffer = buffer
        const filter = ctx.createBiquadFilter()
        filter.type = 'bandpass'
        filter.frequency.value = 3000

        noise.connect(filter)
        filter.connect(ctx.destination)
        noise.onended = () => {
            try {
                noise.disconnect()
                filter.disconnect()
            } catch {
                // Desconexão segura
            }
        }
        noise.start()
    } catch {
        // Ignora bloqueio de autoplay de áudio do navegador
    }
}

export const playBumperChord = () => {
    if (tvState.isTVMuted) return
    try {
        const ctx = getSharedAudioContext()
        if (!ctx) return

        const now = ctx.currentTime
        const freqs = [110, 164.81, 220, 277.18, 329.63] // Acorde A Major 7

        freqs.forEach((freq) => {
            const osc = ctx.createOscillator()
            const gain = ctx.createGain()
            osc.type = 'sawtooth'
            osc.frequency.setValueAtTime(freq * 0.5, now)
            osc.frequency.exponentialRampToValueAtTime(freq, now + 0.3)

            gain.gain.setValueAtTime(0.0008, now)
            gain.gain.linearRampToValueAtTime(0.025, now + 0.18)
            gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.4)

            const filter = ctx.createBiquadFilter()
            filter.type = 'lowpass'
            filter.frequency.setValueAtTime(850, now)

            osc.connect(filter)
            filter.connect(gain)
            gain.connect(ctx.destination)

            osc.start(now)
            osc.stop(now + 1.45)
        })
    } catch {
        // Ignora caso áudio esteja bloqueado
    }
}

/**
 * Acorde ambiente suave em Web Audio usado como fallback se as faixas YouTube Lo-Fi
 * do canal MUSEU HD falharem após o limite de retries.
 */
export const playAmbientLofiFallbackChord = () => {
    if (tvState.isTVMuted) return
    try {
        const ctx = getSharedAudioContext()
        if (!ctx) return

        const now = ctx.currentTime
        const freqs = [174.61, 220, 261.63, 329.63] // Fmaj7 quente

        freqs.forEach((freq) => {
            const osc = ctx.createOscillator()
            const gain = ctx.createGain()
            const filter = ctx.createBiquadFilter()

            osc.type = 'triangle'
            osc.frequency.setValueAtTime(freq, now)
            filter.type = 'lowpass'
            filter.frequency.setValueAtTime(520, now)

            gain.gain.setValueAtTime(0.0005, now)
            gain.gain.linearRampToValueAtTime(0.014, now + 0.8)
            gain.gain.exponentialRampToValueAtTime(0.0001, now + 4.5)

            osc.connect(filter)
            filter.connect(gain)
            gain.connect(ctx.destination)

            osc.start(now)
            osc.stop(now + 4.6)
        })
    } catch {
        // Ignora se bloqueado
    }
}
