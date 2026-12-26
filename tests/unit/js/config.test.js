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
})
