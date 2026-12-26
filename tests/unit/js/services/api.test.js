const mockEq = jest.fn()
const mockUpdate = jest.fn(() => ({ eq: mockEq }))
const mockFrom = jest.fn(() => ({ update: mockUpdate }))

jest.mock('../../../../js/services/supabase.js', () => ({
    supabase: {
        from: (...args) => mockFrom(...args),
    },
}))

import { GameService } from '../../../../js/services/api.js'

describe('GameService.updateGame - Unit Tests', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    it('should send price_paid payload to Supabase games table on success', async () => {
        mockEq.mockResolvedValue({ data: [{ id: 'game-1', price_paid: 179.9 }], error: null })

        await expect(GameService.updateGame('game-1', { price_paid: 179.9 })).resolves.not.toThrow()

        expect(mockFrom).toHaveBeenCalledWith('games')
        expect(mockUpdate).toHaveBeenCalledWith({ price_paid: 179.9 })
        expect(mockEq).toHaveBeenCalledWith('id', 'game-1')
    })

    it('should throw an explicit error when Supabase returns { error }', async () => {
        const dbError = new Error('column "price" of relation "games" does not exist')
        mockEq.mockResolvedValue({ data: null, error: dbError })

        await expect(GameService.updateGame('game-1', { price_paid: 150 })).rejects.toThrow(
            'column "price" of relation "games" does not exist'
        )
    })
})
