describe('Config - Client RAWG Key Hygiene Tests', () => {
    beforeEach(() => {
        jest.resetModules()
        const store = {}
        Object.defineProperty(window, 'localStorage', {
            value: {
                getItem: (k) => (k in store ? store[k] : null),
                setItem: (k, v) => {
                    store[k] = String(v)
                },
                removeItem: (k) => {
                    delete store[k]
                },
                clear: () => {
                    Object.keys(store).forEach((k) => delete store[k])
                },
            },
            configurable: true,
            writable: true,
        })
    })

    it('should not embed a hardcoded RAWG_API_KEY when localStorage is empty', async () => {
        const { Config } = await import('../../../js/config.js')
        expect(Config.RAWG_API_KEY).toBe('')
        expect(Config.isRawgConfigured()).toBe(false)
    })

    it('should allow user-supplied key via setRawgApiKey', async () => {
        const { Config } = await import('../../../js/config.js')
        Config.setRawgApiKey('user_custom_rawg_key_999')
        expect(Config.RAWG_API_KEY).toBe('user_custom_rawg_key_999')
        expect(Config.isRawgConfigured()).toBe(true)
    })

    describe('Static Host Protection (isProxyAvailable & proxyEndpoints)', () => {
        it('should disable proxy and return [] on *.github.io when no PROXY_BASE or DEFAULT_PROXY_BASE is set', async () => {
            const { Config } = await import('../../../js/config.js')
            const ghPagesLoc = {
                origin: 'https://raulimao.github.io',
                hostname: 'raulimao.github.io',
                port: '',
            }

            expect(Config.isProxyAvailable(ghPagesLoc)).toBe(false)
            expect(Config.proxyEndpoints('/proxy/youtube', ghPagesLoc)).toEqual([])
        })

        it('should enable proxy on *.github.io when PROXY_BASE or DEFAULT_PROXY_BASE is configured', async () => {
            const { Config } = await import('../../../js/config.js')
            const ghPagesLoc = {
                origin: 'https://raulimao.github.io',
                hostname: 'raulimao.github.io',
                port: '',
            }

            Config.DEFAULT_PROXY_BASE = 'https://default-backend.example/'
            expect(Config.isProxyAvailable(ghPagesLoc)).toBe(true)
            expect(Config.proxyEndpoints('/proxy/youtube', ghPagesLoc)).toEqual([
                'https://default-backend.example/proxy/youtube',
            ])

            // PROXY_BASE do usuário tem prioridade sobre DEFAULT_PROXY_BASE
            Config.PROXY_BASE = 'https://custom-backend.example/'
            expect(Config.isProxyAvailable(ghPagesLoc)).toBe(true)
            expect(Config.proxyEndpoints('/proxy/youtube', ghPagesLoc)).toEqual([
                'https://custom-backend.example/proxy/youtube',
            ])
        })

        it('should keep proxy available on localhost, 127.0.0.1 and custom Docker/cloud domains', async () => {
            const { Config } = await import('../../../js/config.js')

            const localPort3000 = { origin: 'http://localhost:3000', hostname: 'localhost', port: '3000' }
            expect(Config.isProxyAvailable(localPort3000)).toBe(true)
            expect(Config.proxyEndpoints('/proxy/hltb', localPort3000)).toEqual([
                'http://localhost:3000/proxy/hltb',
                'http://localhost:5500/proxy/hltb',
            ])

            const localPort5500 = { origin: 'http://127.0.0.1:5500', hostname: '127.0.0.1', port: '5500' }
            expect(Config.isProxyAvailable(localPort5500)).toBe(true)
            expect(Config.proxyEndpoints('/proxy/hltb', localPort5500)).toEqual([
                'http://127.0.0.1:5500/proxy/hltb',
            ])

            const customHost = { origin: 'https://gamevault.onrender.com', hostname: 'gamevault.onrender.com', port: '' }
            expect(Config.isProxyAvailable(customHost)).toBe(true)
            expect(Config.proxyEndpoints('/proxy/youtube', customHost)).toEqual([
                'https://gamevault.onrender.com/proxy/youtube',
            ])
        })
    })
})
