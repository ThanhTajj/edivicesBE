const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { afterEach, test } = require('node:test')
const ProductController = require('../src/controllers/ProductController')
const Product = require('../src/models/ProductModel')
const Order = require('../src/models/OrderProduct')
const ProductType = require('../src/models/ProductTypeModel')
const ProductService = require('../src/services/ProductService')

const USER_ID = new mongoose.Types.ObjectId()

const originalOrderFindOne = Order.findOne
const originalProductFindById = Product.findById
const originalProductFindOne = Product.findOne
const originalProductCreate = Product.create
const originalProductFindByIdAndUpdate = Product.findByIdAndUpdate
const originalProductTypeFindOne = ProductType.findOne
const originalProductTypeCreate = ProductType.create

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

const makeProduct = ({ ratedUsers = [], ratingSum = 0, ratingCount = 0, rating = 0 } = {}) => {
  const product = new Product({
    name: 'Test Product',
    image: 'image.png',
    type: new mongoose.Types.ObjectId(),
    price: 10,
    countInStock: 1,
    description: 'Test product',
    ratedUsers,
    ratingSum,
    ratingCount,
    rating
  })

  product.save = async function () {
    const validationError = this.validateSync()
    if (validationError) throw validationError
    return this
  }

  return product
}

afterEach(() => {
  Order.findOne = originalOrderFindOne
  Product.findById = originalProductFindById
  Product.findOne = originalProductFindOne
  Product.create = originalProductCreate
  Product.findByIdAndUpdate = originalProductFindByIdAndUpdate
  ProductType.findOne = originalProductTypeFindOne
  ProductType.create = originalProductTypeCreate
})

test('the model accepts valid half-star ratings and rejects values outside the agreed scale', () => {
  const validRatings = [0.5, 1, 2.5, 4.5, 5]
  for (const rating of validRatings) {
    const product = makeProduct({
      ratedUsers: [{ user: USER_ID, rating }],
      ratingSum: rating,
      ratingCount: 1,
      rating
    })
    assert.equal(product.validateSync(), undefined, `rating ${rating} should be valid`)
  }

  const invalidRatings = [0, -0.5, -2, 5.5, 99, 1.2, Number.NaN, Infinity]
  for (const rating of invalidRatings) {
    const product = makeProduct({
      ratedUsers: [{ user: USER_ID, rating }],
      ratingSum: rating,
      ratingCount: 1
    })
    assert.ok(
      product.validateSync()?.errors['ratedUsers.0.rating'],
      `rating ${rating} should be invalid`
    )
  }
})

test('the rate endpoint accepts all valid half-star ratings and keeps the average within five', async () => {
  Order.findOne = async () => ({ status: 'DELIVERED' })

  for (const rating of [0.5, 1, 2.5, 4.5, 5]) {
    const product = makeProduct()
    Product.findById = async () => product
    const res = response()

    await ProductController.rateProduct(
      { user: { id: USER_ID }, params: { id: product._id }, body: { rating } },
      res
    )

    assert.equal(res.statusCode, 200)
    assert.equal(res.body.status, 'OK')
    assert.equal(product.ratedUsers[0].rating, rating)
    assert.equal(product.rating, rating)
    assert.ok(product.rating <= 5)
  }
})

test('the rate endpoint rejects invalid JSON rating values before querying or mutating data', async () => {
  let orderLookups = 0
  let productLookups = 0
  Order.findOne = async () => {
    orderLookups += 1
    return { status: 'DELIVERED' }
  }
  Product.findById = async () => {
    productLookups += 1
    return makeProduct()
  }

  const invalidBodies = [
    { rating: 0 },
    { rating: -0.5 },
    { rating: -2 },
    { rating: 5.5 },
    { rating: 99 },
    { rating: 1.2 },
    { rating: Number.NaN },
    { rating: Infinity },
    { rating: '4.5' },
    { rating: '99' },
    { rating: null },
    {},
    { rating: [] },
    { rating: {} }
  ]

  for (const body of invalidBodies) {
    const res = response()
    await ProductController.rateProduct(
      { user: { id: USER_ID }, params: { id: 'product-id' }, body },
      res
    )

    assert.equal(res.statusCode, 400, `body ${JSON.stringify(body)} should get 400`)
    assert.equal(res.body.status, 'ERR')
  }

  assert.equal(orderLookups, 0)
  assert.equal(productLookups, 0)
})

test('an invalid update leaves the authenticated user review and aggregates unchanged', async () => {
  const product = makeProduct({
    ratedUsers: [{ user: USER_ID, rating: 2.5, comment: 'Original' }],
    ratingSum: 2.5,
    ratingCount: 1,
    rating: 2.5
  })
  const originalReview = {
    rating: product.ratedUsers[0].rating,
    comment: product.ratedUsers[0].comment
  }
  Order.findOne = async () => ({ status: 'DELIVERED' })
  Product.findById = async () => product
  const res = response()

  await ProductController.rateProduct(
    { user: { id: USER_ID }, params: { id: product._id }, body: { rating: 1.2 } },
    res
  )

  assert.equal(res.statusCode, 400)
  assert.deepEqual(
    {
      rating: product.ratedUsers[0].rating,
      comment: product.ratedUsers[0].comment
    },
    originalReview
  )
  assert.equal(product.ratingSum, 2.5)
  assert.equal(product.rating, 2.5)
})

test('a valid update replaces the existing score without changing the review count', async () => {
  const product = makeProduct({
    ratedUsers: [{ user: USER_ID, rating: 1.5, comment: 'Old' }],
    ratingSum: 1.5,
    ratingCount: 1,
    rating: 1.5
  })
  Order.findOne = async () => ({ status: 'DELIVERED' })
  Product.findById = async () => product
  const res = response()

  await ProductController.rateProduct(
    {
      user: { id: USER_ID },
      params: { id: product._id },
      body: { rating: 4.5, comment: 'Updated' }
    },
    res
  )

  assert.equal(res.body.status, 'OK')
  assert.equal(product.ratedUsers.length, 1)
  assert.equal(product.ratedUsers[0].rating, 4.5)
  assert.equal(product.ratedUsers[0].comment, 'Updated')
  assert.equal(product.ratingCount, 1)
  assert.equal(product.ratingSum, 4.5)
  assert.equal(product.rating, 4.5)
})

test('a user without a delivered order still cannot rate a product', async () => {
  let productLookups = 0
  Order.findOne = async () => null
  Product.findById = async () => {
    productLookups += 1
    return makeProduct()
  }
  const res = response()

  await ProductController.rateProduct(
    {
      user: { id: USER_ID },
      params: { id: 'product-id' },
      body: { rating: 4.5 }
    },
    res
  )

  assert.equal(res.body.status, 'ERR')
  assert.equal(productLookups, 0)
})

test('deleting a review recalculates aggregates from the remaining reviews', async () => {
  const otherUserId = new mongoose.Types.ObjectId()
  const product = makeProduct({
    ratedUsers: [
      { user: USER_ID, rating: 4.5 },
      { user: otherUserId, rating: 2.5 }
    ],
    ratingSum: 7,
    ratingCount: 2,
    rating: 3.5
  })
  Product.findById = async () => product
  const res = response()

  await ProductController.deleteReview(
    { user: { id: USER_ID }, params: { id: product._id } },
    res
  )

  assert.equal(res.body.status, 'OK')
  assert.equal(product.ratedUsers.length, 1)
  assert.equal(product.ratingSum, 2.5)
  assert.equal(product.ratingCount, 1)
  assert.equal(product.rating, 2.5)
})

test('the product-create handler ignores client-supplied review and aggregate fields', async () => {
  let createdData
  Product.findOne = async () => null
  ProductType.findOne = async () => ({ _id: 'type-id' })
  Product.create = async (data) => {
    createdData = data
    return data
  }

  const res = response()
  await ProductController.createProduct({
    body: {
      name: ' Test Product ',
      image: 'image.png',
      type: 'Phone',
      price: 10,
      countInStock: 1,
      description: 'Test product',
      discount: 0,
      ratedUsers: [{ user: USER_ID, rating: 99 }],
      rating: 99,
      ratingCount: 100,
      ratingSum: 9900
    }
  }, res)

  assert.equal(res.statusCode, 200)
  assert.equal(res.body.status, 'OK')
  assert.equal(createdData.name, 'Test Product')
  assert.equal(createdData.image, 'image.png')
  assert.equal(createdData.type, 'type-id')
  assert.equal(createdData.price, 10)
  assert.equal(createdData.countInStock, 1)
  assert.equal(createdData.description, 'Test product')
  assert.equal(createdData.discount, 0)
  assert.equal('ratedUsers' in createdData, false)
  assert.equal('rating' in createdData, false)
  assert.equal('ratingCount' in createdData, false)
  assert.equal('ratingSum' in createdData, false)
})

test('product updates strip managed rating paths from direct and operator payloads', async () => {
  let updateCall
  Product.findById = async () => ({ _id: 'product-id' })
  Product.findByIdAndUpdate = async (...args) => {
    updateCall = args
    return { _id: 'product-id' }
  }

  const result = await ProductService.updateProduct('product-id', {
    name: 'Updated Product',
    ratedUsers: [{ user: USER_ID, rating: 99 }],
    rating: 99,
    ratingCount: 100,
    ratingSum: 9900,
    $set: {
      description: 'Updated description',
      'ratedUsers.0.rating': 99
    },
    $inc: {
      ratingCount: 10,
      selled: 1
    },
    $rename: {
      description: 'rating'
    }
  })

  assert.equal(result.status, 'OK')
  assert.deepEqual(updateCall, [
    'product-id',
    {
      name: 'Updated Product',
      $set: { description: 'Updated description' },
      $inc: { selled: 1 }
    },
    { new: true, runValidators: true }
  ])
})
