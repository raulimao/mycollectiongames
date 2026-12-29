const mockChain = {
    update: jest.fn(),
    select: jest.fn(),
    eq: jest.fn(),
    in: jest.fn(),
    order: jest.fn(),
    limit: jest.fn(),
    maybeSingle: jest.fn(),
}

const mockFrom = jest.fn()

jest.mock('../../../../js/services/supabase.js', () => ({
    supabase: {
        from: (...args) => mockFrom(...args),
    },
}))

import { GameService, SocialService, FeedbackService } from '../../../../js/services/api.js'

describe('GameService.updateGame - Unit Tests', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockFrom.mockReturnValue({ update: mockChain.update })
        mockChain.update.mockReturnValue({ eq: mockChain.eq })
    })

    it('should send price_paid payload to Supabase games table on success', async () => {
        mockChain.eq.mockResolvedValue({ data: [{ id: 'game-1', price_paid: 179.9 }], error: null })

        await expect(GameService.updateGame('game-1', { price_paid: 179.9 })).resolves.not.toThrow()

        expect(mockFrom).toHaveBeenCalledWith('games')
        expect(mockChain.update).toHaveBeenCalledWith({ price_paid: 179.9 })
        expect(mockChain.eq).toHaveBeenCalledWith('id', 'game-1')
    })

    it('should throw an explicit error when Supabase returns { error }', async () => {
        const dbError = new Error('column "price" of relation "games" does not exist')
        mockChain.eq.mockResolvedValue({ data: null, error: dbError })

        await expect(GameService.updateGame('game-1', { price_paid: 150 })).rejects.toThrow(
            'column "price" of relation "games" does not exist'
        )
    })

    it('should skip direct RAWG fallback in searchRawg when proxy fails and no user key is set', async () => {
        const { Config } = await import('../../../../js/config.js')
        const prevKey = Config.RAWG_API_KEY
        Config.RAWG_API_KEY = ''
        global.fetch = jest.fn().mockRejectedValue(new Error('Proxy offline'))

        try {
            const results = await GameService.searchRawg('Metroid Dread')
            expect(results).toEqual([])
            const calledUrls = global.fetch.mock.calls.map((c) => String(c[0]))
            expect(calledUrls.some((u) => u.includes('api.rawg.io'))).toBe(false)
        } finally {
            Config.RAWG_API_KEY = prevKey
        }
    })
})

describe('SocialService & Profile Queries - Regression Protection (select * + error logging)', () => {
    let consoleErrorSpy

    beforeEach(() => {
        jest.clearAllMocks()
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    })

    afterEach(() => {
        consoleErrorSpy.mockRestore()
    })

    it('getProfileStats should use select("*") without nonexistent games_count and log errors', async () => {
        const maybeSingle = jest.fn().mockResolvedValue({
            data: { followers_count: 5, following_count: 3 },
            error: null,
        })
        const eq = jest.fn(() => ({ maybeSingle }))
        const select = jest.fn(() => ({ eq }))
        mockFrom.mockReturnValue({ select })

        const stats = await SocialService.getProfileStats('user-1')

        expect(mockFrom).toHaveBeenCalledWith('profile_stats')
        expect(select).toHaveBeenCalledWith('*')
        expect(stats).toEqual({ followers_count: 5, following_count: 3 })

        // Error case: must log via console.error instead of swallowing silently
        const dbErr = { code: '42703', message: 'column does not exist' }
        maybeSingle.mockResolvedValueOnce({ data: null, error: dbErr })

        const fallback = await SocialService.getProfileStats('user-1')
        expect(fallback).toEqual({ followers_count: 0, following_count: 0, games_count: 0 })
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.any(String), dbErr)
    })

    it('getMyProfile should use select("*") and log errors explicitly', async () => {
        const maybeSingle = jest.fn().mockResolvedValue({
            data: { id: 'user-1', nickname: 'raul' },
            error: null,
        })
        const eq = jest.fn(() => ({ maybeSingle }))
        const select = jest.fn(() => ({ eq }))
        mockFrom.mockReturnValue({ select })

        const profile = await GameService.getMyProfile('user-1')
        expect(mockFrom).toHaveBeenCalledWith('profiles')
        expect(select).toHaveBeenCalledWith('*')
        expect(profile).toEqual({ id: 'user-1', nickname: 'raul' })

        const dbErr = { code: '42703', message: 'profiles error' }
        maybeSingle.mockResolvedValueOnce({ data: null, error: dbErr })

        const failedProfile = await GameService.getMyProfile('user-1')
        expect(failedProfile).toBeNull()
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.any(String), dbErr)
    })

    it('getNetwork should use profiles select("*") and log errors on social_follows or profiles', async () => {
        const eqRelations = jest.fn().mockResolvedValue({
            data: [{ follower_id: 'friend-1' }],
            error: null,
        })
        const selectRelations = jest.fn(() => ({ eq: eqRelations }))

        const inProfiles = jest.fn().mockResolvedValue({
            data: [{ id: 'friend-1', nickname: 'alice', avatar_url: null }],
            error: null,
        })
        const selectProfiles = jest.fn(() => ({ in: inProfiles }))

        mockFrom.mockImplementation((table) => {
            if (table === 'social_follows') return { select: selectRelations }
            if (table === 'profiles') return { select: selectProfiles }
            return {}
        })

        const list = await SocialService.getNetwork('user-1', 'followers')
        expect(selectProfiles).toHaveBeenCalledWith('*')
        expect(list).toHaveLength(1)

        // Error on social_follows must be logged
        const relErr = { message: 'rls blocked social_follows' }
        eqRelations.mockResolvedValueOnce({ data: null, error: relErr })
        const emptyRel = await SocialService.getNetwork('user-1', 'followers')
        expect(emptyRel).toEqual([])
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.any(String), relErr)

        // Error on profiles must be logged
        const profErr = { message: 'rls blocked profiles' }
        inProfiles.mockResolvedValueOnce({ data: null, error: profErr })
        const emptyProf = await SocialService.getNetwork('user-1', 'followers')
        expect(emptyProf).toEqual([])
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.any(String), profErr)
    })

    it('getGlobalFeed should use select("*, social_likes (count)") with default pagination (0..19) and support legacy .limit fallback', async () => {
        const range = jest.fn().mockResolvedValue({
            data: [
                {
                    id: 'feed-1',
                    user_nickname: 'raul',
                    game_title: 'Zelda',
                    social_likes: [{ count: 4 }],
                },
            ],
            error: null,
        })
        const order = jest.fn(() => ({ range }))
        const select = jest.fn(() => ({ order }))
        mockFrom.mockReturnValue({ select })

        const feed = await SocialService.getGlobalFeed()
        expect(mockFrom).toHaveBeenCalledWith('social_feed')
        expect(select).toHaveBeenCalledWith('*, social_likes (count)')
        expect(range).toHaveBeenCalledWith(0, 19)
        expect(feed[0].likes_count).toBe(4)
        expect(feed.hasMore).toBe(false)

        // Legacy mock fallback without .range should still work via .limit(20)
        const limit = jest.fn().mockResolvedValue({
            data: [{ id: 'feed-legacy', social_likes: [{ count: 2 }] }],
            error: null,
        })
        mockFrom.mockReturnValueOnce({
            select: jest.fn(() => ({ order: jest.fn(() => ({ limit })) })),
        })
        const legacyFeed = await SocialService.getGlobalFeed()
        expect(limit).toHaveBeenCalledWith(20)
        expect(legacyFeed[0].likes_count).toBe(2)
        expect(legacyFeed.hasMore).toBe(false)
    })

    it('getGlobalFeed({ offset, limit }) should query .range(offset, offset + limit - 1) and report hasMore when full page returned', async () => {
        const pageRows = Array.from({ length: 20 }, (_, i) => ({
            id: `feed-${20 + i}`,
            user_nickname: 'gamer',
            game_title: `Game ${20 + i}`,
            social_likes: [{ count: i }],
        }))
        const range = jest.fn().mockResolvedValue({ data: pageRows, error: null })
        const order = jest.fn(() => ({ range }))
        const select = jest.fn(() => ({ order }))
        mockFrom.mockReturnValue({ select })

        const page = await SocialService.getGlobalFeed({ offset: 20, limit: 20 })
        expect(range).toHaveBeenCalledWith(20, 39)
        expect(page).toHaveLength(20)
        expect(page[0].likes_count).toBe(0)
        expect(page[19].likes_count).toBe(19)
        expect(page.hasMore).toBe(true)
        expect(page.nextOffset).toBe(40)
    })

    it('getNotifications should use select("*, actor:profiles!actor_id(nickname)") and log errors', async () => {
        const limit = jest.fn().mockResolvedValue({
            data: [{ id: 'uuid-1', action_type: 'FOLLOW', actor: { nickname: 'alice' }, read: false }],
            error: null,
        })
        const order = jest.fn(() => ({ limit }))
        const eq = jest.fn(() => ({ order }))
        const select = jest.fn(() => ({ eq }))
        mockFrom.mockReturnValue({ select })

        const notifs = await SocialService.getNotifications('user-1')
        expect(mockFrom).toHaveBeenCalledWith('notifications')
        expect(select).toHaveBeenCalledWith('*, actor:profiles!actor_id(nickname)')
        expect(notifs).toHaveLength(1)

        const dbErr = { message: 'notifications error' }
        limit.mockResolvedValueOnce({ data: null, error: dbErr })
        const emptyNotifs = await SocialService.getNotifications('user-1')
        expect(emptyNotifs).toEqual([])
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.any(String), dbErr)
    })

    it('getUserLikes, checkIsFollowing and getUserFollowingIds should log errors instead of silencing RLS failures', async () => {
        const rlsErr = { code: '42501', message: 'permission denied for table' }

        // getUserLikes
        const eqLikes = jest.fn().mockResolvedValue({ data: null, error: rlsErr })
        mockFrom.mockReturnValueOnce({ select: jest.fn(() => ({ eq: eqLikes })) })
        const likes = await SocialService.getUserLikes('user-1')
        expect(likes).toEqual([])
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.any(String), rlsErr)

        // checkIsFollowing
        const maybeSingleFollow = jest.fn().mockResolvedValue({ data: null, error: rlsErr })
        const eqFollow2 = jest.fn(() => ({ maybeSingle: maybeSingleFollow }))
        const eqFollow1 = jest.fn(() => ({ eq: eqFollow2 }))
        mockFrom.mockReturnValueOnce({ select: jest.fn(() => ({ eq: eqFollow1 })) })
        const isFollowing = await SocialService.checkIsFollowing('user-1', 'user-2')
        expect(isFollowing).toBe(false)
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.any(String), rlsErr)

        // getUserFollowingIds
        const eqFollowing = jest.fn().mockResolvedValue({ data: null, error: rlsErr })
        mockFrom.mockReturnValueOnce({ select: jest.fn(() => ({ eq: eqFollowing })) })
        const followingIds = await SocialService.getUserFollowingIds('user-1')
        expect(followingIds).toEqual([])
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.any(String), rlsErr)
    })

    it('toggleFollow and toggleLike should log and throw when DELETE is blocked by RLS', async () => {
        const rlsErr = new Error('new row violates row-level security policy')

        // toggleFollow unfollow blocked on DELETE
        const maybeSingleFollow = jest.fn().mockResolvedValue({ data: { follower_id: 'user-1' }, error: null })
        const eqCheck2 = jest.fn(() => ({ maybeSingle: maybeSingleFollow }))
        const eqCheck1 = jest.fn(() => ({ eq: eqCheck2 }))
        const eqDel2 = jest.fn().mockResolvedValue({ error: rlsErr })
        const eqDel1 = jest.fn(() => ({ eq: eqDel2 }))

        mockFrom
            .mockReturnValueOnce({ select: jest.fn(() => ({ eq: eqCheck1 })) })
            .mockReturnValueOnce({ delete: jest.fn(() => ({ eq: eqDel1 })) })

        await expect(SocialService.toggleFollow('user-1', 'user-2')).rejects.toThrow(
            'new row violates row-level security policy'
        )
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.any(String), rlsErr)

        // toggleLike unlike blocked on DELETE
        const maybeSingleLike = jest.fn().mockResolvedValue({ data: { id: 'like-1' }, error: null })
        const eqLikeCheck2 = jest.fn(() => ({ maybeSingle: maybeSingleLike }))
        const eqLikeCheck1 = jest.fn(() => ({ eq: eqLikeCheck2 }))
        const eqLikeDel = jest.fn().mockResolvedValue({ error: rlsErr })

        mockFrom
            .mockReturnValueOnce({ select: jest.fn(() => ({ eq: eqLikeCheck1 })) })
            .mockReturnValueOnce({ delete: jest.fn(() => ({ eq: eqLikeDel })) })

        await expect(SocialService.toggleLike('feed-1', 'user-1')).rejects.toThrow(
            'new row violates row-level security policy'
        )
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.any(String), rlsErr)
    })

    it('markNotificationRead and markAllNotificationsRead should log errors explicitly', async () => {
        const rlsErr = { code: '42501', message: 'rls update denied' }

        const eqRead1 = jest.fn().mockResolvedValue({ error: rlsErr })
        mockFrom.mockReturnValueOnce({ update: jest.fn(() => ({ eq: eqRead1 })) })
        await SocialService.markNotificationRead('notif-1')
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.any(String), rlsErr)

        const eqReadAll2 = jest.fn().mockResolvedValue({ error: rlsErr })
        const eqReadAll1 = jest.fn(() => ({ eq: eqReadAll2 }))
        mockFrom.mockReturnValueOnce({ update: jest.fn(() => ({ eq: eqReadAll1 })) })
        await SocialService.markAllNotificationsRead('user-1')
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.any(String), rlsErr)
    })
})

describe('FeedbackService.submitFeedback - Write-Only RLS Contract Tests', () => {
    let consoleErrorSpy

    beforeEach(() => {
        jest.clearAllMocks()
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    })

    afterEach(() => {
        consoleErrorSpy.mockRestore()
    })

    it('should call supabase.from("community_feedback").insert(payload) WITHOUT chaining .select()', async () => {
        const selectSpy = jest.fn()
        const insertPromise = Promise.resolve({ error: null })
        insertPromise.select = selectSpy
        const insertMock = jest.fn(() => insertPromise)
        mockFrom.mockReturnValueOnce({ insert: insertMock })

        const payload = {
            user_id: 'user-1',
            user_nickname: 'raul',
            category: 'sugestao',
            message: 'Adicionar filtros salvos na coleção',
            page_context: '/?tab=collection',
            user_agent: 'Mozilla/5.0',
            status: 'novo',
        }

        await expect(FeedbackService.submitFeedback(payload)).resolves.toBe(true)

        expect(mockFrom).toHaveBeenCalledWith('community_feedback')
        expect(insertMock).toHaveBeenCalledWith(payload)
        expect(selectSpy).not.toHaveBeenCalled()
    })

    it('should log via console.error and throw when Supabase returns { error }', async () => {
        const dbErr = new Error('new row violates row-level security policy for table "community_feedback"')
        const insertMock = jest.fn().mockResolvedValue({ error: dbErr })
        mockFrom.mockReturnValueOnce({ insert: insertMock })

        await expect(
            FeedbackService.submitFeedback({
                user_id: 'user-1',
                category: 'bug',
                message: 'Erro ao abrir filtro',
                status: 'novo',
            })
        ).rejects.toThrow('new row violates row-level security policy')
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.any(String), dbErr)
    })
})
