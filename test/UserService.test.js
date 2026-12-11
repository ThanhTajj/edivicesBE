const test = require('node:test')
const assert = require('node:assert/strict')
const User = require('../src/models/UserModel')
const RefreshToken = require('../src/models/RefreshTokenModel')
const UserService = require('../src/services/UserService')

test('a regular user cannot promote their account while updating their name', async () => {
    const originalFindOne = User.findOne
    const originalFindByIdAndUpdate = User.findByIdAndUpdate
    const existingUser = { _id: 'user-id', isAdmin: false }
    let update

    User.findOne = async () => existingUser
    User.findByIdAndUpdate = (id, data) => ({
        select: async (projection) => {
            assert.equal(projection, '-password')
            update = data
            return { ...existingUser, ...data }
        }
    })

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
    User.findByIdAndUpdate = (id, data) => ({
        select: async (projection) => {
            assert.equal(projection, '-password')
            update = data
            return { ...existingUser, ...data }
        }
    })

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
    let projection

    User.findOne = async () => ({ _id: 'user-id' })
    User.findByIdAndUpdate = (id, data, options) => ({
        select: async (selectedFields) => {
            projection = selectedFields
            update = { id, data, options }
            return { ...data, isAdmin: false }
        }
    })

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
        assert.equal(projection, '-password')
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

        test('deleteUser revokes refresh sessions before deleting the user', async () => {
            const originalFindOne = User.findOne
            const originalFindByIdAndDelete = User.findByIdAndDelete
            const originalUpdateMany = RefreshToken.updateMany
            const calls = []

            User.findOne = async () => ({ _id: 'user-id' })
            RefreshToken.updateMany = async (filter, update) => {
                calls.push({ type: 'revoke', filter, update })
            }
            User.findByIdAndDelete = async () => {
                calls.push({ type: 'delete' })
            }

            try {
                const response = await UserService.deleteUser('user-id')

                assert.equal(response.status, 'OK')
                assert.deepEqual(calls.map(({ type }) => type), ['revoke', 'delete'])
                assert.deepEqual(calls[0].filter, { userId: 'user-id', revokedAt: null })
                assert.ok(calls[0].update.$set.revokedAt instanceof Date)
            } finally {
                User.findOne = originalFindOne
                User.findByIdAndDelete = originalFindByIdAndDelete
                RefreshToken.updateMany = originalUpdateMany
            }
        })

        test('deleteManyUser revokes all selected users refresh sessions before deleting users', async () => {
            const originalDeleteMany = User.deleteMany
            const originalUpdateMany = RefreshToken.updateMany
            const ids = ['user-a', 'user-b']
            const calls = []

            RefreshToken.updateMany = async (filter, update) => {
                calls.push({ type: 'revoke', filter, update })
            }
            User.deleteMany = async (filter) => {
                calls.push({ type: 'delete', filter })
            }

            try {
                const response = await UserService.deleteManyUser(ids)

                assert.equal(response.status, 'OK')
                assert.deepEqual(calls.map(({ type }) => type), ['revoke', 'delete'])
                assert.deepEqual(calls[0].filter, { userId: { $in: ids }, revokedAt: null })
                assert.deepEqual(calls[1].filter, { _id: ids })
            } finally {
                User.deleteMany = originalDeleteMany
                RefreshToken.updateMany = originalUpdateMany
            }
        })
        assert.equal(queried, false)
    } finally {
        User.findOne = originalFindOne
    }
})
