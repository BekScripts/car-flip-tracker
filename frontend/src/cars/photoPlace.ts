import type { CarDetail } from '../api/cars.ts'
import type { SavedFile } from '../api/files.ts'
import { carName } from '../domain/cars.ts'
import type { Place } from '../files/uploads.ts'
import { formatDayOf } from '../format/date.ts'

/** Where the photos of a car are sent. Not its receipts, which belong to its expenses. */
export const photosOf = (car: CarDetail): Place => ({
  address: `/api/cars/${String(car.id)}/photos`,
  carId: car.id,
  words: ['photo', 'photos'],
  name: `the ${carName(car)}`,
  gone: 'The car was deleted.',
  // Said on every screen, the page of the car too.
  tryAgain: 'See “Photos” on its page.',
})

/** "Photo 2 of 7, added Dec 31, 2026". */
export const photoLabel = (photos: readonly SavedFile[], photo: SavedFile) =>
  `Photo ${String(photos.indexOf(photo) + 1)} of ${String(photos.length)}, added ${formatDayOf(photo.created_at)}`
