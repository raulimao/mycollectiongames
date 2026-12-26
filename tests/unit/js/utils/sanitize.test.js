import { escapeHtml, sanitizeUrl } from '../../../../js/utils/sanitize.js'

describe('sanitize.js - Unit Tests', () => {
    describe('escapeHtml', () => {
        it('should escape HTML special characters and XSS payloads', () => {
            expect(escapeHtml('& < > " \'')).toBe('&amp; &lt; &gt; &quot; &#39;')
            expect(escapeHtml('<script>alert("xss")</script>')).toBe(
                '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'
            )
            expect(escapeHtml('<img src=x onerror=alert(1)>')).toBe(
                '&lt;img src=x onerror=alert(1)&gt;'
            )
            expect(escapeHtml("' onclick='alert(1)'")).toBe(
                '&#39; onclick=&#39;alert(1)&#39;'
            )
        })

        it('should handle null, undefined, and numbers safely', () => {
            expect(escapeHtml(null)).toBe('')
            expect(escapeHtml(undefined)).toBe('')
            expect(escapeHtml(0)).toBe('0')
            expect(escapeHtml(42)).toBe('42')
        })
    })

    describe('sanitizeUrl', () => {
        it('should allow http, https, and safe relative URLs', () => {
            expect(sanitizeUrl('https://example.com/cover.jpg')).toBe('https://example.com/cover.jpg')
            expect(sanitizeUrl('http://localhost:5500/img/a.png')).toBe('http://localhost:5500/img/a.png')
            expect(sanitizeUrl('/img/cover.webp')).toBe('/img/cover.webp')
            expect(sanitizeUrl('./assets/icon.svg')).toBe('./assets/icon.svg')
        })

        it('should block javascript, data, vbscript, and control characters', () => {
            const fallback = 'https://placehold.co/60x90?text=?'
            expect(sanitizeUrl('javascript:alert(1)')).toBe('')
            expect(sanitizeUrl('JAVASCRIPT:alert(1)', fallback)).toBe(fallback)
            expect(sanitizeUrl('  javascript:alert(1)  ', fallback)).toBe(fallback)
            expect(sanitizeUrl('java\nscript:alert(1)', fallback)).toBe(fallback)
            expect(sanitizeUrl('data:text/html,<script>alert(1)</script>', fallback)).toBe(fallback)
            expect(sanitizeUrl('vbscript:msgbox(1)', fallback)).toBe(fallback)
            expect(sanitizeUrl('//evil.com/phish.js', fallback)).toBe(fallback)
            expect(sanitizeUrl('', fallback)).toBe(fallback)
            expect(sanitizeUrl(null, fallback)).toBe(fallback)
        })
    })
})
