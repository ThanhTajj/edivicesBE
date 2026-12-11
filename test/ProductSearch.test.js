const assert = require('node:assert/strict')
const { afterEach, test } = require('node:test')
const ProductController = require('../src/controllers/ProductController')
const Product = require('../src/models/ProductModel')
const ProductService = require('../src/services/ProductService')

const originalCountDocuments = Product.countDocuments
const originalFind = Product.find
const originalFindOne = Product.findOne
const originalCreate = Product.create
const originalGetAllProduct = ProductService.getAllProduct
const ProductType = require('../src/models/ProductTypeModel')
const originalProductTypeFindOne = ProductType.findOne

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

afterEach(() => {
  Product.countDocuments = originalCountDocuments
  Product.find = originalFind
  Product.findOne = originalFindOne
  Product.create = originalCreate
  ProductService.getAllProduct = originalGetAllProduct
  ProductType.findOne = originalProductTypeFindOne
})

test('get-all validates keyword, pagination, and sort types before calling the service', async () => {
  let serviceCalls = 0
  ProductService.getAllProduct = async () => {
    serviceCalls += 1
    return { status: 'OK' }
  }

  const invalidQueries = [
    { filter: 'x'.repeat(101) },
    { filter: {} },
    { filter: [] },
    { limit: '0' },
    { limit: '-1' },
    { limit: '1.5' },
    { limit: 'not-a-number' },
    { limit: {} },
    { limit: [] },
    { limit: Number.NaN },
    { limit: Infinity },
    { page: '-1' },
    { page: '1.5' },
    { page: 'not-a-number' },
    { page: {} },
    { page: [] },
    { page: Number.NaN },
    { page: Infinity },
    { page: 10001, limit: 100 },
    { sort: { 0: '1', 1: 'name' } },
    { sort: ['1', 'name'] },
    { type: { $ne: '' } }
  ]

  for (const query of invalidQueries) {
    const res = response()
    await ProductController.getAllProduct({ query }, res)
    assert.equal(res.statusCode, 400, `query ${JSON.stringify(query)} should be rejected`)
    assert.equal(res.body.status, 'ERR')
  }

  assert.equal(serviceCalls, 0)
})

test('get-all applies bounded defaults and clamps oversized limits', async () => {
  const calls = []
  ProductService.getAllProduct = async (...args) => {
    calls.push(args)
    return { status: 'OK' }
  }

  const defaultResponse = response()
  await ProductController.getAllProduct({ query: {} }, defaultResponse)
  assert.equal(defaultResponse.statusCode, 200)
  assert.deepEqual(calls[0], [100, 0, undefined, undefined, undefined])

  const validResponse = response()
  await ProductController.getAllProduct(
    { query: { filter: 'phone', page: '2', limit: '12', sort: '1,name', type: 'Phone' } },
    validResponse
  )
  assert.equal(validResponse.statusCode, 200)
  assert.deepEqual(calls[1], [12, 2, '1,name', 'phone', 'Phone'])

  const clampedResponse = response()
  await ProductController.getAllProduct(
    { query: { limit: '999999999999999999999999999999999999' } },
    clampedResponse
  )
  assert.equal(clampedResponse.statusCode, 200)
  assert.equal(calls[2][0], 100)
})

test('get-all treats blank filters as an omitted filter', async () => {
  const calls = []
  ProductService.getAllProduct = async (...args) => {
    calls.push(args)
    return { status: 'OK' }
  }

  for (const filter of ['', '   ']) {
    const res = response()
    await ProductController.getAllProduct({ query: { filter } }, res)
    assert.equal(res.statusCode, 200)
  }

  assert.equal(calls.length, 2)
  assert.equal(calls[0][3], undefined)
  assert.equal(calls[1][3], undefined)
})

test('search endpoint uses the current defaults and literal regex matching', async () => {
  const names = ['Device .* ^ $ ( [ \\\\ literal', 'Other product']
  let capturedQuery
  let capturedLimit
  let capturedSkip
  Product.countDocuments = async (query) => {
    capturedQuery = query
    return names.filter((name) =>
      new RegExp(query.name.$regex, query.name.$options).test(name)
    ).length
  }
  Product.find = (query) => {
    capturedQuery = query
    return {
      limit(value) {
        capturedLimit = value
        return this
      },
      skip(value) {
        capturedSkip = value
        return Promise.resolve(names.filter((name) =>
          new RegExp(query.name.$regex, query.name.$options).test(name)
        ))
      }
    }
  }

  const keyword = '.* ^ $ ( [ \\'
  const res = response()
  await ProductController.searchProduct({ query: { keyword } }, res)

  assert.equal(res.statusCode, 200)
  assert.equal(capturedQuery.name.$options, 'i')
  assert.equal(capturedLimit, 10)
  assert.equal(capturedSkip, 0)
  assert.equal(res.body.total, 1)
  assert.equal(res.body.data[0], names[0])
  assert.equal(res.body.pageCurrent, 1)
  assert.equal(res.body.totalPage, 1)
  assert.ok(new RegExp(capturedQuery.name.$regex, 'i').test(names[0]))
  assert.ok(!new RegExp(capturedQuery.name.$regex, 'i').test('unrelated product'))
})

test('search endpoint rejects invalid keywords and pagination before database access', async () => {
  let databaseCalls = 0
  Product.countDocuments = async () => {
    databaseCalls += 1
    return 0
  }
  Product.find = () => {
    databaseCalls += 1
    throw new Error('invalid search should not reach Product.find')
  }

  const invalidQueries = [
    {},
    { keyword: '' },
    { keyword: '   ' },
    { keyword: 'x'.repeat(101) },
    { keyword: {} },
    { keyword: [] },
    { keyword: { $ne: '' } },
    { keyword: 'valid', limit: '0' },
    { keyword: 'valid', limit: '-1' },
    { keyword: 'valid', limit: '1.5' },
    { keyword: 'valid', limit: 'nope' },
    { keyword: 'valid', limit: {} },
    { keyword: 'valid', limit: [] },
    { keyword: 'valid', page: '-1' },
    { keyword: 'valid', page: '1.5' },
    { keyword: 'valid', page: 'nope' },
    { keyword: 'valid', page: {} },
    { keyword: 'valid', page: [] },
    { keyword: 'valid', page: 100001, limit: 10 }
  ]

  for (const query of invalidQueries) {
    const res = response()
    await ProductController.searchProduct({ query }, res)
    assert.equal(res.statusCode, 400, `query ${JSON.stringify(query)} should be rejected`)
    assert.equal(res.body.status, 'ERR')
  }

  assert.equal(databaseCalls, 0)
})

test('search endpoint accepts valid pagination and caps limit at 100', async () => {
  let capturedLimit
  let capturedSkip
  Product.countDocuments = async () => 250
  Product.find = () => ({
    limit(value) {
      capturedLimit = value
      return this
    },
    skip(value) {
      capturedSkip = value
      return Promise.resolve([])
    }
  })

  const validResponse = response()
  await ProductController.searchProduct(
    { query: { keyword: 'phone', page: '3', limit: '20' } },
    validResponse
  )
  assert.equal(validResponse.statusCode, 200)
  assert.equal(capturedLimit, 20)
  assert.equal(capturedSkip, 60)
  assert.equal(validResponse.body.pageCurrent, 4)
  assert.equal(validResponse.body.totalPage, 13)

  const cappedResponse = response()
  await ProductController.searchProduct(
    { query: { keyword: 'phone', page: '1', limit: '101' } },
    cappedResponse
  )
  assert.equal(cappedResponse.statusCode, 200)
  assert.equal(capturedLimit, 100)
  assert.equal(capturedSkip, 100)
})

test('get-all service escapes regex metacharacters without changing other filters or sort', async () => {
  const originalCountDocuments = Product.countDocuments
  const originalFind = Product.find
  let capturedQuery
  let capturedLimit
  let capturedSkip
  let capturedSort
  const products = [{ name: 'literal .* [ phone' }]

  Product.countDocuments = async (query) => {
    capturedQuery = query
    return products.length
  }
  Product.find = (query) => {
    capturedQuery = query
    return {
      populate() {
        return this
      },
      limit(value) {
        capturedLimit = value
        return this
      },
      skip(value) {
        capturedSkip = value
        return this
      },
      sort(value) {
        capturedSort = value
        return Promise.resolve(products.filter((product) =>
          new RegExp(query.name.$regex, query.name.$options).test(product.name)
        ))
      }
    }
  }

  try {
    const result = await ProductService.getAllProduct(8, 0, undefined, '.* [', undefined)

    assert.equal(result.status, 'OK')
    assert.equal(result.data[0], products[0])
    assert.equal(capturedLimit, 8)
    assert.equal(capturedSkip, 0)
    assert.deepEqual(capturedSort, { createdAt: 1 })
    assert.deepEqual(capturedQuery.name, { $regex: '\\.\\* \\[', $options: 'i' })
    assert.ok(new RegExp(capturedQuery.name.$regex, 'i').test(products[0].name))
    assert.ok(!new RegExp(capturedQuery.name.$regex, 'i').test('unrelated phone'))
  } finally {
    Product.countDocuments = originalCountDocuments
    Product.find = originalFind
  }
})

test('product-name duplicate checks treat regex metacharacters literally', async () => {
  const name = ' .* ^ $ ( [ \\ '
  let capturedQuery
  Product.findOne = async (query) => {
    capturedQuery = query
    return null
  }
  ProductType.findOne = async () => ({ _id: 'type-id' })
  Product.create = async (product) => product

  const result = await ProductService.createProduct({
    name,
    type: 'Phone',
    discount: 0
  })

  assert.equal(result.status, 'OK')
  assert.equal(
    capturedQuery.name.$regex,
    `^${name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`
  )
  assert.ok(new RegExp(capturedQuery.name.$regex, 'i').test(name.trim()))
  assert.ok(!new RegExp(capturedQuery.name.$regex, 'i').test('Other product'))
})
