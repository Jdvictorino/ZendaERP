CREATE TABLE "internal_number_series" (
    "companyId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "digits" INTEGER NOT NULL,
    "nextValue" BIGINT NOT NULL,
    CONSTRAINT "internal_number_series_pkey" PRIMARY KEY ("companyId", "type"),
    CONSTRAINT "internal_number_series_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "internal_number_series_type_check" CHECK ("type" IN ('sales', 'purchases', 'employees')),
    CONSTRAINT "internal_number_series_value_check" CHECK ("nextValue" > 0),
    CONSTRAINT "internal_number_series_digits_check" CHECK ("digits" BETWEEN 1 AND 12)
);
