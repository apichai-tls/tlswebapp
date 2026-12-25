-- Idempotent migration for Hotel Partner QR Ordering & Exclusive Accounts Portal
-- Safe to run multiple times; does not modify any existing rows or tables.

CREATE TABLE IF NOT EXISTS "HotelPartner" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "code" TEXT,
  "address" TEXT,
  "lat" DOUBLE PRECISION,
  "lng" DOUBLE PRECISION,
  "branchId" TEXT,
  "contactName" TEXT,
  "contactPhone" TEXT,
  "contactEmail" TEXT,
  "logoUrl" TEXT,
  "welcomeNote" TEXT,
  "commissionType" TEXT NOT NULL DEFAULT 'percentage',
  "commissionValue" DOUBLE PRECISION NOT NULL DEFAULT 10,
  "paymentMode" TEXT NOT NULL DEFAULT 'both',
  "priceListId" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HotelPartner_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "HotelPartner_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "ShopLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "HotelPartner_slug_key" ON "HotelPartner"("slug");
CREATE INDEX IF NOT EXISTS "HotelPartner_isActive_idx" ON "HotelPartner"("isActive");
CREATE INDEX IF NOT EXISTS "HotelPartner_branchId_idx" ON "HotelPartner"("branchId");

CREATE TABLE IF NOT EXISTS "HotelAccount" (
  "id" TEXT NOT NULL,
  "hotelId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "passwordHash" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'front_desk',
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "lastLoginAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HotelAccount_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "HotelAccount_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "HotelPartner"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "HotelAccount_email_key" ON "HotelAccount"("email");
CREATE INDEX IF NOT EXISTS "HotelAccount_hotelId_idx" ON "HotelAccount"("hotelId");
CREATE INDEX IF NOT EXISTS "HotelAccount_role_idx" ON "HotelAccount"("role");

CREATE TABLE IF NOT EXISTS "HotelOrder" (
  "id" TEXT NOT NULL,
  "orderCode" TEXT NOT NULL,
  "hotelId" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "roomNumber" TEXT NOT NULL,
  "guestName" TEXT NOT NULL,
  "guestPhone" TEXT,
  "guestNote" TEXT,
  "paymentPreference" TEXT NOT NULL DEFAULT 'charge_to_room',
  "expressOption" TEXT,
  "serviceSummary" TEXT,
  "estimatedTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "commissionTypeSnapshot" TEXT NOT NULL DEFAULT 'percentage',
  "commissionValueSnapshot" DOUBLE PRECISION NOT NULL DEFAULT 10,
  "commissionStatus" TEXT NOT NULL DEFAULT 'PENDING',
  "commissionPaidAt" TIMESTAMP(3),
  "commissionNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HotelOrder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "HotelOrder_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "HotelPartner"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "HotelOrder_orderCode_key" ON "HotelOrder"("orderCode");
CREATE UNIQUE INDEX IF NOT EXISTS "HotelOrder_jobId_key" ON "HotelOrder"("jobId");
CREATE INDEX IF NOT EXISTS "HotelOrder_hotelId_createdAt_idx" ON "HotelOrder"("hotelId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "HotelOrder_hotelId_roomNumber_idx" ON "HotelOrder"("hotelId", "roomNumber");
CREATE INDEX IF NOT EXISTS "HotelOrder_commissionStatus_idx" ON "HotelOrder"("commissionStatus");

-- Extended Hotel Partner fields (idempotent)
ALTER TABLE "HotelPartner" ADD COLUMN IF NOT EXISTS "totalRooms" INTEGER;
ALTER TABLE "HotelPartner" ADD COLUMN IF NOT EXISTS "taxId" TEXT;
ALTER TABLE "HotelPartner" ADD COLUMN IF NOT EXISTS "billingCompanyName" TEXT;
ALTER TABLE "HotelPartner" ADD COLUMN IF NOT EXISTS "contractStartDate" TEXT;
ALTER TABLE "HotelPartner" ADD COLUMN IF NOT EXISTS "contractEndDate" TEXT;
ALTER TABLE "HotelPartner" ADD COLUMN IF NOT EXISTS "internalNote" TEXT;

-- Per-room QR codes & default addresses (idempotent)
CREATE TABLE IF NOT EXISTS "HotelRoom" (
  "id" TEXT NOT NULL,
  "hotelId" TEXT NOT NULL,
  "roomNumber" TEXT NOT NULL,
  "floor" TEXT,
  "defaultAddress" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HotelRoom_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "HotelRoom_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "HotelPartner"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "HotelRoom_hotelId_roomNumber_key" ON "HotelRoom"("hotelId", "roomNumber");
CREATE INDEX IF NOT EXISTS "HotelRoom_hotelId_idx" ON "HotelRoom"("hotelId");

-- Default pickup & delivery fee per hotel (idempotent)
ALTER TABLE "HotelPartner" ADD COLUMN IF NOT EXISTS "defaultDeliveryFee" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- Standard vs Member Price List difference commission model (idempotent)
ALTER TABLE "HotelPartner" ADD COLUMN IF NOT EXISTS "memberPriceListId" TEXT;
ALTER TABLE "HotelOrder" ADD COLUMN IF NOT EXISTS "memberTotalSnapshot" DOUBLE PRECISION;
