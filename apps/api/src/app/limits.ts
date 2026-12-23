/** Days a row is kept. The upkeep function deletes what is older. */
export const KEPT_DAYS = {
  groceryReadings: 7,
  observations: 30,
  /** Since the device last called. Everything it sent goes with it. */
  devices: 90,
  priceReports: 90,
};

/** What can be added in one day (UTC). A row is one sent price or report.
 *
 *  The Free plan holds 1 GB. Measured on Postgres 18 with indexes, a price
 *  takes at most 3,054 bytes: 229 itself, 104 for its daily price and 2,721
 *  for a new product with the longest texts (a usual one takes about 320).
 *  30 days x 4,000 rows x 3,054 bytes = 366 MB
 *  90 days x 1,000 devices x 230 bytes = 21 MB
 *  Together 387 MB, under half. Reports are smaller than prices, also over
 *  their 90 days. */
export const DAILY = { deviceRows: 300, rows: 4_000, devices: 1_000 };
