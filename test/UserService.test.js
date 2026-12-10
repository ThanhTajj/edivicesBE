const test = require('node:test')
const assert = require('node:assert/strict')
const User = require('../src/models/UserModel')
const UserService = require('../src/services/UserService')

test('a regular user cannot promote their account while updating their name', async () => {
    const originalFindOne = User.findOne
    const originalFindByIdAndUpdate = User.findByIdAndUpdate
    const existingUser = { _id: 'user-id', isAdmin: false }
    let update

    User.findOne = async () => existingUser
    User.findByIdAndUpdate = async (id, data) => {
        update = data
        return { ...existingUser, ...data }
    }

    try {
        const result = await UserService.updateUser('user-id', {
            name: 'Taylor',
            isAdmin: true
        })

        assert.deepEqual(update, { name: 'Taylor' })
        assert.equal(result.data.name, 'Taylor')
        assert.equal(result.data.isAdmin, false)
    } finally {
        User.findOne = originalFindOne
        User.findByIdAndUpdate = originalFindByIdAndUpdate
    }
})

test('an admin retains admin privileges when updating their profile', async () => {
    const originalFindOne = User.findOne
    const originalFindByIdAndUpdate = User.findByIdAndUpdate
    const existingUser = { _id: 'admin-id', name: 'Admin', isAdmin: true }
    let update

    User.findOne = async () => existingUser
    User.findByIdAndUpdate = async (id, data) => {
        update = data
        return { ...existingUser, ...data }
    }

    try {
        const result = await UserService.updateUser('admin-id', {
            name: 'Updated Admin',
            isAdmin: false
        })

        assert.deepEqual(update, { name: 'Updated Admin' })
        assert.equal(result.data.name, 'Updated Admin')
        assert.equal(result.data.isAdmin, true)
    } finally {
        User.findOne = originalFindOne
        User.findByIdAndUpdate = originalFindByIdAndUpdate
    }
})

test('updateUser only persists allowed profile fields', async () => {
    const originalFindOne = User.findOne
    const originalFindByIdAndUpdate = User.findByIdAndUpdate
    let update

    User.findOne = async () => ({ _id: 'user-id' })
    User.findByIdAndUpdate = async (id, data, options) => {
        update = { id, data, options }
        return { ...data, isAdmin: false }
    }

    try {
        const result = await UserService.updateUser('user-id', {
            name: 'Taylor',
            email: 'taylor@example.com',
            phone: '0123456789',
            address: 'Main Street',
            avatar: 'avatar-data',
            city: 'Hanoi',
            isAdmin: true,
            password: 'new-password'
        })

        assert.equal(result.status, 'OK')
        assert.deepEqual(update, {
            id: 'user-id',
            data: {
                name: 'Taylor',
                email: 'taylor@example.com',
                phone: '0123456789',
                address: 'Main Street',
                avatar: 'avatar-data',
                city: 'Hanoi'
            },
            options: { new: true }
        })
    } finally {
        User.findOne = originalFindOne
        User.findByIdAndUpdate = originalFindByIdAndUpdate
    }
})

test('updateUser rejects payloads containing no allowed profile fields', async () => {
    const originalFindOne = User.findOne
    let queried = false
    User.findOne = async () => {
        queried = true
        return { _id: 'user-id' }
    }

    try {
        const result = await UserService.updateUser('user-id', { isAdmin: true })

        assert.deepEqual(result, {
            status: 'ERR',
            message: 'No valid user profile fields provided'
        })
        assert.equal(queried, false)
    } finally {
        User.findOne = originalFindOne
    }
})
