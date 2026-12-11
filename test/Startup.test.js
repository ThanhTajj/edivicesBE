const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { app, startServer } = require('../src')

const withStartupMocks = async ({ mongoUri, connectionError } = {}, callback) => {
    const originalConnect = mongoose.connect
    const originalListen = app.listen
    const originalLog = console.log
    const originalError = console.error
    const originalExitCode = process.exitCode
    const originalMongoDb = process.env.MONGO_DB
    const originalLegacyMongoDb = process.env.Mongo_DB
    const events = []
    const logs = []

    delete process.env.MONGO_DB
    delete process.env.Mongo_DB
    if (mongoUri !== undefined) {
        process.env.MONGO_DB = mongoUri
    }

    mongoose.connect = async (...args) => {
        events.push({ type: 'connect', args })
        if (connectionError) {
            throw connectionError
        }
    }
    app.listen = (...args) => {
        events.push({ type: 'listen', args })
        return {}
    }
    console.log = (...args) => logs.push(args.join(' '))
    console.error = (...args) => logs.push(args.join(' '))
    process.exitCode = undefined

    try {
        await callback({ events, logs })
    } finally {
        mongoose.connect = originalConnect
        app.listen = originalListen
        console.log = originalLog
        console.error = originalError
        process.exitCode = originalExitCode

        delete process.env.MONGO_DB
        delete process.env.Mongo_DB
        if (originalMongoDb !== undefined) {
            process.env.MONGO_DB = originalMongoDb
        } else if (originalLegacyMongoDb !== undefined) {
            process.env.Mongo_DB = originalLegacyMongoDb
        }
    }
}

test('connects to MongoDB before listening for HTTP requests', async () => {
    const mongoUri = 'mongodb://user:password@db.example/app'

    await withStartupMocks({ mongoUri }, async ({ events }) => {
        await startServer()

        assert.deepEqual(events.map(({ type }) => type), ['connect', 'listen'])
        assert.equal(events[0].args[0], mongoUri)
    })
})

test('logs a safe error and exits unsuccessfully when MongoDB connection fails', async () => {
    const connectionError = new Error('mongodb://user:password@db.example/app')

    await withStartupMocks({ mongoUri: 'mongodb://user:password@db.example/app', connectionError }, async ({ logs }) => {
        await startServer()

        assert.equal(process.exitCode, 1)
        assert.ok(logs.some((message) => message.includes('MongoDB connection failed')))
        assert.ok(!logs.some((message) => message.includes('password')))
    })
})

test('does not listen when MongoDB connection fails', async () => {
    await withStartupMocks({
        mongoUri: 'mongodb://user:password@db.example/app',
        connectionError: new Error('connection refused')
    }, async ({ events }) => {
        await startServer()

        assert.deepEqual(events.map(({ type }) => type), ['connect'])
    })
})

test('fails before connecting or listening when MongoDB configuration is missing', async () => {
    await withStartupMocks({}, async ({ events, logs }) => {
        await startServer()

        assert.equal(process.exitCode, 1)
        assert.deepEqual(events, [])
        assert.ok(logs.some((message) => message.includes('MONGO_DB')))
    })
})
