const assert = require('node:assert/strict')
const { afterEach, test } = require('node:test')
const ProductType = require('../src/models/ProductTypeModel')
const ProductController = require('../src/controllers/ProductController')

const originalFind = ProductType.find
const originalFindById = ProductType.findById
const originalFindByIdAndUpdate = ProductType.findByIdAndUpdate

let types

const sortTypes = (sort) => {
    const fields = Object.entries(sort)
    return [...types].sort((first, second) => {
        for (const [field, direction] of fields) {
            const firstValue = first[field]
            const secondValue = second[field]
            const comparison = field === 'type'
                ? firstValue.localeCompare(secondValue, 'vi', { sensitivity: 'base' })
                : firstValue < secondValue ? -1 : firstValue > secondValue ? 1 : 0

            if (comparison !== 0) {
                return comparison * direction
            }
        }

        return 0
    })
}

const response = () => ({
    statusCode: 200,
    body: null,
    status(code) {
        this.statusCode = code
        return this
    },
    json(body) {
        this.body = body
        return this
    }
})

const setUpProductTypes = () => {
    types = [
        { _id: 'phone', type: 'Phone', order: 0 },
        { _id: 'tv', type: 'Tivi', order: 0 },
        { _id: 'earphones', type: 'Earphones', order: 2 },
        { _id: 'laptop', type: 'Laptop', order: 1 },
        { _id: 'ram', type: 'Ram', order: 3 },
        { _id: 'keyboard', type: 'Bàn phím', order: 5 }
    ]

    ProductType.findById = async (id) => types.find((type) => type._id === id) || null
    ProductType.findByIdAndUpdate = async (id, update) => {
        const type = types.find((item) => item._id === id)
        if (!type) return null
        Object.assign(type, update.$set)
        return { ...type }
    }
    ProductType.find = () => ({
        sort(sort) {
            return {
                collation: async (collation) => {
                    assert.deepEqual(collation, { locale: 'vi', strength: 1 })
                    return sortTypes(sort)
                }
            }
        }
    })
}

afterEach(() => {
    ProductType.find = originalFind
    ProductType.findById = originalFindById
    ProductType.findByIdAndUpdate = originalFindByIdAndUpdate
})

test('updating order persists it and the list API returns the new order after reload', async () => {
    setUpProductTypes()
    const updateResponse = response()

    await ProductController.updateProductType(
        { params: { id: 'earphones' }, body: { order: 1 } },
        updateResponse
    )

    assert.equal(updateResponse.body.status, 'OK')
    assert.equal(updateResponse.body.data.order, 1)
    assert.equal(types.find((type) => type._id === 'earphones').order, 1)

    const expected = ['Phone', 'Tivi', 'Earphones', 'Laptop', 'Ram', 'Bàn phím']
    for (let reload = 0; reload < 2; reload += 1) {
        const listResponse = response()
        await ProductController.getAllTypeProduct(
            { query: { sort: 'manual' } },
            listResponse
        )
        assert.deepEqual(listResponse.body.data.map((type) => type.type), expected)
    }
})

test('the list API uses deterministic tie-breakers for matching order values', async () => {
    setUpProductTypes()
    const listResponse = response()

    await ProductController.getAllTypeProduct(
        { query: { sort: 'manual' } },
        listResponse
    )

    assert.deepEqual(
        listResponse.body.data.map((type) => type.type),
        ['Phone', 'Tivi', 'Laptop', 'Earphones', 'Ram', 'Bàn phím']
    )
})

test('an order update for an unknown product type is not reported as successful', async () => {
    setUpProductTypes()
    const updateResponse = response()

    await ProductController.updateProductType(
        { params: { id: 'missing' }, body: { order: 1 } },
        updateResponse
    )

    assert.equal(updateResponse.statusCode, 404)
    assert.equal(updateResponse.body.status, 'ERR')
})
