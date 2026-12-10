const isValidProductRating = (rating) =>
  typeof rating === 'number' &&
  Number.isFinite(rating) &&
  rating >= 0.5 &&
  rating <= 5 &&
  Number.isInteger(rating * 2)

module.exports = { isValidProductRating }
