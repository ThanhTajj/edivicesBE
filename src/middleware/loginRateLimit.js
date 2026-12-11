const { createHmac, randomBytes } = require('crypto')

const WINDOW_MS = 15 * 60 * 1000
const MAX_ATTEMPTS_PER_IP = 30
const MAX_ATTEMPTS_PER_IP_AND_IDENTITY = 5
const MAX_STORE_ENTRIES = 20000

const assertPositiveInteger = (value, name) => {
    if (!Number.isInteger(value) || value <= 0) {
        throw new RangeError(`${name} must be a positive integer`)
    }
}

const createMemoryStore = ({ maxEntries = MAX_STORE_ENTRIES } = {}) => {
    assertPositiveInteger(maxEntries, 'maxEntries')
    const buckets = new Map()
    let nextCleanupAt = 0

    return {
        async consume(key, now, windowMs, limit) {
            if (now >= nextCleanupAt) {
                for (const [bucketKey, bucket] of buckets) {
                    if (bucket.resetAt <= now) {
                        buckets.delete(bucketKey)
                    }
                }
                nextCleanupAt = now + Math.min(windowMs, 60 * 1000)
            }

            let bucket = buckets.get(key)
            if (!bucket || bucket.resetAt <= now) {
                if (buckets.size >= maxEntries) {
                    // Bound memory use; high-cardinality traffic may evict older buckets.
                    const oldestKey = buckets.keys().next().value
                    if (oldestKey !== undefined) {
                        buckets.delete(oldestKey)
                    }
                }
                bucket = { count: 0, resetAt: now + windowMs }
                buckets.set(key, bucket)
            } else {
                buckets.delete(key)
                buckets.set(key, bucket)
            }

            if (bucket.count >= limit) {
                return { allowed: false, resetAt: bucket.resetAt }
            }

            bucket.count += 1
            return { allowed: true, resetAt: bucket.resetAt }
        }
    }
}

const createLoginRateLimiter = ({
    windowMs = WINDOW_MS,
    maxAttemptsPerIp = MAX_ATTEMPTS_PER_IP,
    maxAttemptsPerIpAndIdentity = MAX_ATTEMPTS_PER_IP_AND_IDENTITY,
    now = Date.now,
    store = createMemoryStore()
} = {}) => {
    assertPositiveInteger(windowMs, 'windowMs')
    assertPositiveInteger(maxAttemptsPerIp, 'maxAttemptsPerIp')
    assertPositiveInteger(maxAttemptsPerIpAndIdentity, 'maxAttemptsPerIpAndIdentity')
    if (!store || typeof store.consume !== 'function') {
        throw new TypeError('store must provide an async consume method')
    }

    const keySecret = randomBytes(32)
    const digest = (value) => createHmac('sha256', keySecret).update(value).digest('hex')

    return async (req, res, next) => {
        const requestTime = now()
        // Use the socket peer only; forwarded headers remain untrusted without known proxy topology.
        const remoteAddress = req.socket?.remoteAddress || 'unknown'
        const identity = typeof req.body?.email === 'string'
            ? req.body.email.trim().toLowerCase()
            : ''
        const ipKey = `ip:${digest(`ip\u0000${remoteAddress}`)}`
        const identityKey = `identity:${digest(`identity\u0000${remoteAddress}\u0000${identity}`)}`

        let decisions
        try {
            decisions = await Promise.all([
                store.consume(ipKey, requestTime, windowMs, maxAttemptsPerIp),
                store.consume(identityKey, requestTime, windowMs, maxAttemptsPerIpAndIdentity)
            ])
        } catch (error) {
            return next(error)
        }

        const blockedBuckets = decisions.filter((decision) => !decision.allowed)
        if (blockedBuckets.length > 0) {
            const retryAt = Math.max(...blockedBuckets.map((decision) => decision.resetAt))
            const retryAfterSeconds = Math.max(1, Math.ceil((retryAt - requestTime) / 1000))
            return res
                .status(429)
                .set('Retry-After', String(retryAfterSeconds))
                .set('Cache-Control', 'no-store')
                .json({
                    status: 'ERR',
                    message: 'Too many login attempts. Please try again later.'
                })
        }

        return next()
    }
}

const loginRateLimiter = createLoginRateLimiter()

module.exports = {
    createLoginRateLimiter,
    loginRateLimiter
}
