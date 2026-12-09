-- ══════════════════════════════════════════════════════════════════
-- IDEMPOTENT SCHEMA BASELINE — safe on ANY database state.
--
-- Production was provisioned with `prisma db push`, so a classic
-- non-baselined `migrate deploy` used to fail with 42P07 (relation
-- already exists). Every statement below is guarded:
--   * tables/indexes  → IF NOT EXISTS
--   * foreign keys     → DROP CONSTRAINT IF EXISTS + ADD CONSTRAINT
-- so this migration converges the schema no matter what already
-- exists: fresh DBs get everything, drifted DBs get only what is
-- missing, synced DBs no-op and just record the migration.
--
-- Regenerate after schema.prisma changes with:
--   bun run db:baseline
-- (and clear stale _prisma_migrations rows for this name first —
-- Admin → System Health → Database Schema → Repair does that).
--
-- It can also be pasted as-is into the Supabase SQL Editor for a
-- manual production repair.
-- ══════════════════════════════════════════════════════════════════
-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE IF NOT EXISTS "AuthUser" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL DEFAULT '',
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'staff',
    "department" TEXT NOT NULL DEFAULT 'Management',
    "position" TEXT NOT NULL DEFAULT 'Staff',
    "avatarUrl" TEXT,
    "phone" TEXT,
    "dateOfBirth" TEXT,
    "gender" TEXT,
    "address" TEXT,
    "city" TEXT,
    "country" TEXT,
    "nationality" TEXT,
    "idType" TEXT,
    "idNumber" TEXT,
    "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT false,
    "twoFactorSecret" TEXT,
    "twoFactorBackupCodes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastLoginAt" TIMESTAMP(3),
    "failedLoginAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "lastPasswordChangedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuthUser_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "RefreshToken" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenFamilyId" TEXT NOT NULL,
    "userAgent" TEXT,
    "ipAddress" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "replacedBy" TEXT,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PasswordReset" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "ipAddress" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordReset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Property" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "address" TEXT,
    "city" TEXT,
    "country" TEXT NOT NULL DEFAULT 'Nepal',
    "currency" TEXT NOT NULL DEFAULT 'NPR',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kathmandu',
    "phone" TEXT,
    "email" TEXT,
    "starRating" INTEGER NOT NULL DEFAULT 3,
    "totalRooms" INTEGER NOT NULL DEFAULT 0,
    "logoUrl" TEXT,
    "taxRate" DOUBLE PRECISION NOT NULL DEFAULT 13.0,
    "serviceCharge" DOUBLE PRECISION NOT NULL DEFAULT 10.0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Property_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "RoomType" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "baseOccupancy" INTEGER NOT NULL,
    "maxOccupancy" INTEGER NOT NULL,
    "bedConfig" TEXT NOT NULL DEFAULT '1 King Bed',
    "areaSqFt" DOUBLE PRECISION,
    "areaSqM" DOUBLE PRECISION,
    "view" TEXT,
    "amenities" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "RoomType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Room" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "floor" INTEGER NOT NULL,
    "wing" TEXT,
    "building" TEXT,
    "typeId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',
    "status" TEXT NOT NULL DEFAULT 'vacant_clean',
    "view" TEXT,
    "accessibility" BOOLEAN NOT NULL DEFAULT false,
    "connectingRoomId" TEXT,
    "ipPhoneExt" TEXT,
    "tvChannel" TEXT,
    "notes" TEXT,

    CONSTRAINT "Room_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "RoomRestriction" (
    "id" TEXT NOT NULL,
    "roomTypeId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "restrictionType" TEXT NOT NULL,
    "value" INTEGER,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "RoomRestriction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "RatePlan" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',
    "roomTypeId" TEXT,
    "baseRate" DOUBLE PRECISION NOT NULL,
    "taxInclusive" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "channel" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RatePlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "DailyRate" (
    "id" TEXT NOT NULL,
    "ratePlanId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "rate" DOUBLE PRECISION NOT NULL,
    "available" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdByName" TEXT,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "DailyRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "GuestCategory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "propertyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GuestCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Guest" (
    "id" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "title" TEXT,
    "category" TEXT,
    "companyName" TEXT,
    "vatPanNumber" TEXT,
    "telephone" TEXT,
    "website" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "nationality" TEXT,
    "idType" TEXT,
    "idNumber" TEXT,
    "dateOfBirth" TIMESTAMP(3),
    "gender" TEXT,
    "address" TEXT,
    "city" TEXT,
    "country" TEXT,
    "vipLevel" TEXT NOT NULL DEFAULT 'none',
    "loyaltyPoints" INTEGER NOT NULL DEFAULT 0,
    "loyaltyTier" TEXT NOT NULL DEFAULT 'none',
    "preferences" TEXT,
    "notes" TEXT,
    "totalStays" INTEGER NOT NULL DEFAULT 0,
    "totalRevenue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "lastStayAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Guest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Reservation" (
    "id" TEXT NOT NULL,
    "confirmationNo" TEXT NOT NULL,
    "reservationNumber" TEXT,
    "propertyId" TEXT NOT NULL,
    "guestId" TEXT,
    "roomId" TEXT,
    "roomTypeId" TEXT,
    "ratePlanId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'confirmed',
    "reservationType" TEXT NOT NULL DEFAULT 'individual',
    "adults" INTEGER NOT NULL DEFAULT 1,
    "children" INTEGER NOT NULL DEFAULT 0,
    "checkIn" TIMESTAMP(3) NOT NULL,
    "checkOut" TIMESTAMP(3) NOT NULL,
    "roomRate" DOUBLE PRECISION NOT NULL,
    "totalAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "paidAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "creditLimit" DOUBLE PRECISION NOT NULL DEFAULT 15000,
    "specialRequests" TEXT,
    "source" TEXT,
    "paymentStatus" TEXT NOT NULL DEFAULT 'unpaid',
    "guaranteed" BOOLEAN NOT NULL DEFAULT false,
    "company" TEXT,
    "poNumber" TEXT,
    "notes" TEXT,
    "bookedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Reservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Folio" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "guestId" TEXT NOT NULL,
    "folioType" TEXT NOT NULL DEFAULT 'guest',
    "status" TEXT NOT NULL DEFAULT 'open',
    "balance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Folio_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "FolioTransaction" (
    "id" TEXT NOT NULL,
    "folioId" TEXT NOT NULL,
    "transactionType" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "taxAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalAmount" DOUBLE PRECISION NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "reference" TEXT,
    "outlet" TEXT,
    "postedBy" TEXT,
    "journalEntryId" TEXT,
    "isVoided" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "FolioTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "FolioPayment" (
    "id" TEXT NOT NULL,
    "folioId" TEXT NOT NULL,
    "paymentMethod" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "reference" TEXT,
    "cardType" TEXT,
    "exchangeRate" DOUBLE PRECISION,
    "foreignAmount" DOUBLE PRECISION,
    "receivedBy" TEXT,
    "status" TEXT NOT NULL DEFAULT 'completed',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "FolioPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Outlet" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "description" TEXT,
    "location" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Outlet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "TaxConfiguration" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "rate" DOUBLE PRECISION NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "appliesTo" TEXT,
    "outletId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "TaxConfiguration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "MenuItem" (
    "id" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "price" DOUBLE PRECISION NOT NULL,
    "taxRate" DOUBLE PRECISION NOT NULL DEFAULT 0.13,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "allergens" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "recipeId" TEXT,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "MenuItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PosOrder" (
    "id" TEXT NOT NULL,
    "outletId" TEXT,
    "orderType" TEXT NOT NULL DEFAULT 'dine_in',
    "tableNumber" INTEGER,
    "guestName" TEXT,
    "guestPhone" TEXT,
    "notes" TEXT,
    "reservationId" TEXT,
    "folioId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "serverName" TEXT,
    "guestCount" INTEGER NOT NULL DEFAULT 1,
    "totalAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "taxAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "discountAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "serviceCharge" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "paymentStatus" TEXT NOT NULL DEFAULT 'unpaid',
    "billNo" TEXT,
    "settledAt" TIMESTAMP(3),
    "settledBy" TEXT,
    "resettleCount" INTEGER NOT NULL DEFAULT 0,
    "reprintCount" INTEGER NOT NULL DEFAULT 0,
    "kotSeq" INTEGER NOT NULL DEFAULT 0,
    "kotPrintedAt" TIMESTAMP(3),
    "billPrintedAt" TIMESTAMP(3),
    "servedAt" TIMESTAMP(3),
    "isComplimentary" BOOLEAN NOT NULL DEFAULT false,
    "compReason" TEXT,
    "compBy" TEXT,
    "customerAddress" TEXT,
    "customerPanVat" TEXT,
    "companyId" TEXT,
    "crmGuestId" TEXT,
    "deliveryPersonId" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "cancelKotNo" INTEGER,
    "splitFromId" TEXT,
    "mergedFrom" TEXT,
    "eventId" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "refundedAt" TIMESTAMP(3),
    "refundReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "PosOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PosPayment" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "tenderedAmount" DOUBLE PRECISION,
    "changeAmount" DOUBLE PRECISION,
    "cardType" TEXT,
    "cardLast4" TEXT,
    "authCode" TEXT,
    "provider" TEXT,
    "referenceNo" TEXT,
    "customerName" TEXT,
    "customerPhone" TEXT,
    "dueDate" TIMESTAMP(3),
    "reservationId" TEXT,
    "folioId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'completed',
    "receivedBy" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "PosPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "OrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "menuItemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unitPrice" DOUBLE PRECISION NOT NULL,
    "totalPrice" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "notes" TEXT,
    "voidReason" TEXT,
    "isComplimentary" BOOLEAN NOT NULL DEFAULT false,
    "compReason" TEXT,
    "displayName" TEXT,
    "cancelKotNo" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "OrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PosSetting" (
    "id" TEXT NOT NULL,
    "billPrefix" TEXT NOT NULL DEFAULT 'INV',
    "billNextNo" INTEGER NOT NULL DEFAULT 1,
    "kotPrefix" TEXT NOT NULL DEFAULT 'KOT',
    "enableServiceCharge" BOOLEAN NOT NULL DEFAULT false,
    "serviceChargeRate" DOUBLE PRECISION NOT NULL DEFAULT 10,
    "roundTo" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "printHeader" TEXT,
    "printFooter" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "PosSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PosTable" (
    "id" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "seats" INTEGER NOT NULL DEFAULT 4,
    "zone" TEXT,
    "status" TEXT NOT NULL DEFAULT 'available',
    "features" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "PosTable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PosReservation" (
    "id" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "tableNumber" INTEGER,
    "guestName" TEXT NOT NULL,
    "guestPhone" TEXT,
    "partySize" INTEGER NOT NULL DEFAULT 2,
    "reservedAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'booked',
    "notes" TEXT,
    "orderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "PosReservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PosCompany" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "panVatNo" TEXT,
    "phone" TEXT,
    "contactPerson" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "PosCompany_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PosDeliveryPerson" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "PosDeliveryPerson_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PosActivity" (
    "id" TEXT NOT NULL,
    "orderId" TEXT,
    "action" TEXT NOT NULL,
    "details" TEXT,
    "userName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "PosActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "WastageLog" (
    "id" TEXT NOT NULL,
    "outletId" TEXT,
    "itemName" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'food',
    "quantity" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'kg',
    "unitCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "value" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL DEFAULT 'spoilage',
    "recordedBy" TEXT,
    "approvedBy" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "WastageLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "HkTask" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "taskType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "assignedTo" TEXT,
    "inspectedBy" TEXT,
    "scheduledTime" TIMESTAMP(3) NOT NULL,
    "completedTime" TIMESTAMP(3),
    "estimatedMinutes" INTEGER NOT NULL DEFAULT 30,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "HkTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "HkInspectionAudit" (
    "id" TEXT NOT NULL,
    "hkTaskId" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "roomNumber" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "performedBy" TEXT NOT NULL,
    "reason" TEXT,
    "checklistJson" TEXT,
    "photosJson" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "HkInspectionAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "LostFound" (
    "id" TEXT NOT NULL,
    "roomId" TEXT,
    "itemName" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT,
    "storageLocation" TEXT,
    "foundBy" TEXT NOT NULL,
    "foundDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedBy" TEXT,
    "claimDate" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'found',
    "identityVerified" BOOLEAN NOT NULL DEFAULT false,
    "claimAttachment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "LostFound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "HkWorkFlow" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'low',
    "category" TEXT NOT NULL DEFAULT 'maintenance',
    "area" TEXT,
    "roomId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "assignedTo" TEXT,
    "assignedByName" TEXT,
    "requestedDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueDate" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "HkWorkFlow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Event" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "organizerName" TEXT NOT NULL,
    "organizerPhone" TEXT,
    "organizerEmail" TEXT,
    "organizerGuestId" TEXT,
    "takenByName" TEXT,
    "takenByPhone" TEXT,
    "eventType" TEXT NOT NULL,
    "venue" TEXT,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "expectedPax" INTEGER NOT NULL,
    "actualPax" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'confirmed',
    "totalRevenue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "depositAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "depositPaid" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "notes" TEXT,
    "lastMoveReason" TEXT,
    "lastMovedAt" TIMESTAMP(3),
    "lastMovedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Employee" (
    "id" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "department" TEXT NOT NULL,
    "position" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'staff',
    "hireDate" TIMESTAMP(3),
    "salary" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'active',
    "avatarUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Employee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "NightAudit" (
    "id" TEXT NOT NULL,
    "businessDate" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "startedBy" TEXT,
    "completedBy" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "roomRevenue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "fAndBRevenue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "otherRevenue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalRevenue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalTax" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "occupancy" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalRooms" INTEGER NOT NULL DEFAULT 0,
    "occupiedRooms" INTEGER NOT NULL DEFAULT 0,
    "arrivals" INTEGER NOT NULL DEFAULT 0,
    "departures" INTEGER NOT NULL DEFAULT 0,
    "adr" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "revpar" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "NightAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CashierShift" (
    "id" TEXT NOT NULL,
    "sessionNo" INTEGER NOT NULL,
    "cashierName" TEXT NOT NULL,
    "cashierId" TEXT,
    "shiftType" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "openingFloat" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "closingFloat" DOUBLE PRECISION,
    "totalPayments" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalRefunds" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "variance" DOUBLE PRECISION,
    "transactionCount" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'open',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "CashierShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InventoryItem" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "currentStock" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "reorderPoint" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "unitCost" DOUBLE PRECISION NOT NULL,
    "supplier" TEXT,
    "location" TEXT,
    "minStock" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "maxStock" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "barcode" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "InventoryItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "StockMovement" (
    "id" TEXT NOT NULL,
    "inventoryItemId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',
    "type" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Recipe" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "outletId" TEXT,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',
    "servings" INTEGER NOT NULL DEFAULT 1,
    "instructions" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Recipe_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "RecipeIngredient" (
    "id" TEXT NOT NULL,
    "recipeId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',
    "inventoryItemId" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "unit" TEXT,
    "notes" TEXT,

    CONSTRAINT "RecipeIngredient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "WorkOrder" (
    "id" TEXT NOT NULL,
    "roomId" TEXT,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "status" TEXT NOT NULL DEFAULT 'open',
    "category" TEXT NOT NULL,
    "assignedTo" TEXT,
    "reportedBy" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "LedgerAccount" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "subtype" TEXT,
    "description" TEXT,
    "department" TEXT,
    "parentId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "LedgerAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "JournalEntry" (
    "id" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "fiscalYear" TEXT,
    "voucherType" TEXT,
    "voucherNo" TEXT,
    "narration" TEXT,
    "attachments" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "sourceModule" TEXT,
    "sourceId" TEXT,
    "createdBy" TEXT,
    "postedBy" TEXT,
    "postedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "JournalEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "JournalEntryLine" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "subAccountId" TEXT,
    "ledgerFolio" TEXT,
    "debit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "credit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "narration" TEXT,
    "remarks" TEXT,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "JournalEntryLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "AccountingPeriod" (
    "id" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "periodType" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "closedBy" TEXT,
    "closedAt" TIMESTAMP(3),
    "openingTrialBalance" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "AccountingPeriod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Reconciliation" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "accountName" TEXT,
    "accountCode" TEXT,
    "bankName" TEXT,
    "statementDate" TIMESTAMP(3),
    "statementBalance" DOUBLE PRECISION NOT NULL,
    "bookBalance" DOUBLE PRECISION NOT NULL,
    "difference" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reconciledBy" TEXT,
    "reconciledAt" TIMESTAMP(3),
    "adjustments" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Reconciliation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Attendance" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "position" TEXT NOT NULL,
    "checkIn" TEXT,
    "checkOut" TEXT,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'present',
    "late" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Payroll" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "position" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "baseSalary" DOUBLE PRECISION NOT NULL,
    "variablePay" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "overtime" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "deductions" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "netPay" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "processedBy" TEXT,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Payroll_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Vendor" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contact" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "category" TEXT NOT NULL,
    "rating" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'active',
    "lastOrderDate" TIMESTAMP(3),
    "totalOrders" INTEGER NOT NULL DEFAULT 0,
    "address" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Vendor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PurchaseOrder" (
    "id" TEXT NOT NULL,
    "poNumber" TEXT NOT NULL,
    "vendor" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expectedDelivery" TEXT,
    "items" TEXT NOT NULL,
    "totalAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "notes" TEXT,
    "terms" TEXT,
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Requisition" (
    "id" TEXT NOT NULL,
    "requestDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "department" TEXT NOT NULL,
    "requestor" TEXT NOT NULL,
    "items" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "totalItems" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Requisition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Asset" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "purchaseDate" TIMESTAMP(3),
    "purchaseCost" DOUBLE PRECISION NOT NULL,
    "currentValue" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'operational',
    "warrantyExpiry" TIMESTAMP(3),
    "lastMaintenance" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Asset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SupportTicket" (
    "id" TEXT NOT NULL,
    "ticketNo" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'general',
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "status" TEXT NOT NULL DEFAULT 'open',
    "createdBy" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "assignedTo" TEXT,
    "assignedName" TEXT,
    "resolution" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "RoomMoveLog" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "confirmationNo" TEXT,
    "fromRoomId" TEXT,
    "fromRoomNumber" TEXT,
    "toRoomId" TEXT,
    "toRoomNumber" TEXT,
    "fromCheckIn" TIMESTAMP(3),
    "toCheckIn" TIMESTAMP(3),
    "fromCheckOut" TIMESTAMP(3),
    "toCheckOut" TIMESTAMP(3),
    "moveType" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "changedBy" TEXT,
    "changedByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "RoomMoveLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Channel" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "logo" TEXT,
    "status" TEXT NOT NULL DEFAULT 'connected',
    "lastSync" TIMESTAMP(3),
    "totalBookings" INTEGER NOT NULL DEFAULT 0,
    "monthlyCommission" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "mappingStatus" TEXT NOT NULL DEFAULT 'complete',
    "commissionRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Channel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "BookingContact" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "contactType" TEXT NOT NULL DEFAULT 'person',
    "salutation" TEXT,
    "firstName" TEXT,
    "lastName" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "mobile" TEXT,
    "companyName" TEXT,
    "companyAddress" TEXT,
    "city" TEXT,
    "country" TEXT,
    "taxId" TEXT,
    "website" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "BookingContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "GuestDocument" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "guestId" TEXT,
    "docType" TEXT NOT NULL,
    "docNumber" TEXT,
    "docExpiry" TIMESTAMP(3),
    "issueCountry" TEXT,
    "issueDate" TIMESTAMP(3),
    "placeOfIssue" TEXT,
    "filePath" TEXT,
    "fileName" TEXT,
    "fileSize" INTEGER,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "GuestDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "RoomRatePosting" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "folioId" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "postingDate" TIMESTAMP(3) NOT NULL,
    "roomRate" DOUBLE PRECISION NOT NULL,
    "taxAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "serviceCharge" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalAmount" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'posted',
    "postedBy" TEXT,
    "voidedBy" TEXT,
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "RoomRatePosting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ActivityLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "details" TEXT,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT,

    CONSTRAINT "ActivityLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SecurityEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "level" TEXT NOT NULL DEFAULT 'info',
    "userId" TEXT,
    "email" TEXT,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "path" TEXT,
    "method" TEXT,
    "details" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecurityEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "WaitlistEntry" (
    "id" TEXT NOT NULL,
    "guestName" TEXT NOT NULL,
    "contactPhone" TEXT,
    "contactEmail" TEXT,
    "roomPreference" TEXT,
    "roomTypeId" TEXT,
    "checkInDate" TEXT NOT NULL,
    "checkOutDate" TEXT NOT NULL,
    "adults" INTEGER NOT NULL DEFAULT 2,
    "children" INTEGER NOT NULL DEFAULT 0,
    "priority" TEXT NOT NULL DEFAULT 'Normal',
    "status" TEXT NOT NULL DEFAULT 'Waiting',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "WaitlistEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "WakeUpCall" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT,
    "roomId" TEXT,
    "roomNumber" TEXT NOT NULL,
    "guestName" TEXT NOT NULL,
    "scheduledTime" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "phoneExtension" TEXT,
    "notes" TEXT,
    "snoozeCount" INTEGER NOT NULL DEFAULT 0,
    "calledAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "date" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "WakeUpCall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "LeaveRequest" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "leaveType" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "duration" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "reason" TEXT,
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "LeaveRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PerformanceReview" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "position" TEXT NOT NULL,
    "reviewPeriod" TEXT NOT NULL,
    "reviewDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewerName" TEXT NOT NULL,
    "reviewerId" TEXT,
    "attendanceScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "taskScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "guestSatScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "punctualityScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "overallScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "strengths" TEXT,
    "improvements" TEXT,
    "goals" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Draft',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "PerformanceReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "TrainingSession" (
    "id" TEXT NOT NULL,
    "courseName" TEXT NOT NULL,
    "instructor" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "duration" TEXT NOT NULL,
    "enrolled" INTEGER NOT NULL DEFAULT 0,
    "maxCapacity" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Upcoming',
    "category" TEXT NOT NULL,
    "description" TEXT,
    "location" TEXT,
    "department" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "TrainingSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "TrainingEnrollment" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Enrolled',
    "score" DOUBLE PRECISION,
    "feedback" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "TrainingEnrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ShiftExchange" (
    "id" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "requesterName" TEXT NOT NULL,
    "requesterDept" TEXT NOT NULL,
    "fromShift" TEXT NOT NULL,
    "toShift" TEXT NOT NULL,
    "targetId" TEXT,
    "targetName" TEXT,
    "exchangeDate" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "ShiftExchange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "JobPosting" (
    "id" TEXT NOT NULL,
    "position" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "employmentType" TEXT NOT NULL DEFAULT 'Full-time',
    "description" TEXT,
    "requirements" TEXT,
    "salaryMin" DOUBLE PRECISION,
    "salaryMax" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'Draft',
    "postedBy" TEXT,
    "postedAt" TIMESTAMP(3),
    "deadline" TIMESTAMP(3),
    "appliedCount" INTEGER NOT NULL DEFAULT 0,
    "screeningCount" INTEGER NOT NULL DEFAULT 0,
    "interviewCount" INTEGER NOT NULL DEFAULT 0,
    "offerCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "JobPosting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "JobApplication" (
    "id" TEXT NOT NULL,
    "postingId" TEXT NOT NULL,
    "applicantName" TEXT NOT NULL,
    "applicantEmail" TEXT,
    "applicantPhone" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Applied',
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    "resumeUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "JobApplication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Budget" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "fiscalYear" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "accountId" TEXT,
    "accountName" TEXT,
    "accountCode" TEXT,
    "department" TEXT,
    "budgetedAmount" DOUBLE PRECISION NOT NULL,
    "actualAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'Active',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Budget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Invoice" (
    "id" TEXT NOT NULL,
    "invoiceNumber" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'sales',
    "vendorName" TEXT,
    "customerName" TEXT,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueDate" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'Draft',
    "subtotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "taxAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "paidAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InvoiceLineItem" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "unitPrice" DOUBLE PRECISION NOT NULL,
    "taxRate" DOUBLE PRECISION NOT NULL DEFAULT 13,
    "totalAmount" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "InvoiceLineItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "TaxReturn" (
    "id" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "periodType" TEXT NOT NULL DEFAULT 'monthly',
    "totalSales" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalPurchases" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "vatOutput" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "vatInput" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "vatPayable" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "tdsWithheld" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "tdsDeposited" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "filingDate" TEXT,
    "filingRef" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "notes" TEXT,
    "filedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "TaxReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "TaxDeduction" (
    "id" TEXT NOT NULL,
    "transactionDate" TEXT NOT NULL,
    "transactionRef" TEXT,
    "deducteeName" TEXT NOT NULL,
    "deducteePAN" TEXT,
    "tdsSection" TEXT NOT NULL DEFAULT '194C',
    "amount" DOUBLE PRECISION NOT NULL,
    "tdsRate" DOUBLE PRECISION NOT NULL DEFAULT 2,
    "tdsAmount" DOUBLE PRECISION NOT NULL,
    "deposited" BOOLEAN NOT NULL DEFAULT false,
    "depositedDate" TEXT,
    "challanRef" TEXT,
    "period" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "TaxDeduction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CostCenter" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'department',
    "parentCode" TEXT,
    "department" TEXT,
    "budgetAllocated" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "budgetUsed" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "CostCenter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CostAllocation" (
    "id" TEXT NOT NULL,
    "costCenterId" TEXT NOT NULL,
    "journalLineId" TEXT,
    "accountId" TEXT,
    "amount" DOUBLE PRECISION NOT NULL,
    "allocationDate" TEXT NOT NULL,
    "description" TEXT,
    "sourceType" TEXT NOT NULL DEFAULT 'manual',
    "sourceRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "CostAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmployeeDocument" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "documentType" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "documentNumber" TEXT,
    "issueDate" TEXT,
    "expiryDate" TEXT,
    "fileUrl" TEXT,
    "fileSize" INTEGER,
    "mimeType" TEXT,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "verifiedBy" TEXT,
    "verifiedAt" TEXT,
    "notes" TEXT,
    "tags" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "EmployeeDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Grievance" (
    "id" TEXT NOT NULL,
    "grievanceNumber" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'complaint',
    "priority" TEXT NOT NULL DEFAULT 'medium',
    "category" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "raisedById" TEXT NOT NULL,
    "raisedByName" TEXT NOT NULL,
    "raisedByDept" TEXT NOT NULL,
    "raisedDate" TEXT NOT NULL,
    "assignedToId" TEXT,
    "assignedToName" TEXT,
    "resolution" TEXT,
    "resolvedDate" TEXT,
    "resolvedById" TEXT,
    "resolvedByName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "isAnonymous" BOOLEAN NOT NULL DEFAULT false,
    "attachments" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Grievance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "DisciplinaryAction" (
    "id" TEXT NOT NULL,
    "grievanceId" TEXT,
    "employeeId" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "employeeDept" TEXT NOT NULL,
    "actionType" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "incidentDate" TEXT NOT NULL,
    "actionDate" TEXT NOT NULL,
    "issuedById" TEXT NOT NULL,
    "issuedByName" TEXT NOT NULL,
    "effectiveFrom" TEXT,
    "effectiveTo" TEXT,
    "status" TEXT NOT NULL DEFAULT 'issued',
    "appealNotes" TEXT,
    "appealDate" TEXT,
    "appealStatus" TEXT,
    "attachments" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "DisciplinaryAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "OvertimeEntry" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "regularHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "overtimeHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "otType" TEXT NOT NULL DEFAULT 'regular',
    "otMultiplier" DOUBLE PRECISION NOT NULL DEFAULT 1.5,
    "hourlyRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "otAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "OvertimeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SalaryStructure" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "baseSalary" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "hra" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "da" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "transport" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "medical" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "specialAllow" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "payFrequency" TEXT NOT NULL DEFAULT 'monthly',
    "effectiveDate" TEXT NOT NULL,
    "endDate" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "SalaryStructure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "BenefitPlan" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "employeeContribPct" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "employerContribPct" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "maxAmount" DOUBLE PRECISION,
    "enrolledCount" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'active',
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "BenefitPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "DeductionType" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "ratePct" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "fixedAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "applicability" TEXT NOT NULL DEFAULT 'all',
    "threshold" DOUBLE PRECISION,
    "monthlyCollection" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "DeductionType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmployeeBenefit" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "frequency" TEXT NOT NULL DEFAULT 'monthly',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeBenefit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmployeeDeduction" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "frequency" TEXT NOT NULL DEFAULT 'monthly',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeDeduction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "FixedAsset" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "location" TEXT,
    "purchaseDate" TEXT NOT NULL,
    "purchaseCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "salvageValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "usefulLifeYears" INTEGER NOT NULL DEFAULT 5,
    "depreciationMethod" TEXT NOT NULL DEFAULT 'straight_line',
    "accumulatedDepreciation" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "netBookValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "bookValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "depreciationRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "lastDepreciationDate" TIMESTAMP(3),
    "glAccountId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "disposedAt" TIMESTAMP(3),
    "disposalValue" DOUBLE PRECISION,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "condition" TEXT NOT NULL DEFAULT 'good',
    "conditionNotes" TEXT,
    "lastConditionCheck" TIMESTAMP(3),
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "FixedAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "AssetConditionLog" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "fromCondition" TEXT NOT NULL,
    "toCondition" TEXT NOT NULL,
    "reason" TEXT,
    "notes" TEXT,
    "valuationImpact" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "bookValueBefore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "bookValueAfter" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "journalEntryId" TEXT,
    "changedBy" TEXT,
    "changedByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "AssetConditionLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "AssetDisposal" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "disposalDate" TEXT NOT NULL,
    "disposalValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "bookValueAtDisposal" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "gainLoss" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "AssetDisposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "BankAccount" (
    "id" TEXT NOT NULL,
    "bankName" TEXT NOT NULL,
    "accountNumber" TEXT NOT NULL,
    "accountType" TEXT NOT NULL DEFAULT 'checking',
    "currency" TEXT NOT NULL DEFAULT 'NPR',
    "currentBalance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "availableBalance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "openingBalance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "branch" TEXT,
    "ifscSwiftCode" TEXT,
    "glAccountId" TEXT,
    "lastTransactionDate" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "BankAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "BankTransaction" (
    "id" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "debit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "credit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "balance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "type" TEXT NOT NULL DEFAULT 'deposit',
    "status" TEXT NOT NULL DEFAULT 'posted',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "BankTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "BankTransfer" (
    "id" TEXT NOT NULL,
    "fromAccountId" TEXT NOT NULL,
    "toAccountId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "date" TEXT NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'completed',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "BankTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ProfitCenter" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "revenue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "directCosts" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "laborCosts" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "materialCosts" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "overheadCosts" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "grossProfit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "marginPct" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "period" TEXT NOT NULL DEFAULT '2025-01',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "ProfitCenter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SystemSetting" (
    "id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'string',
    "description" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "SystemSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Campaign" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'email',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "segment" TEXT,
    "subject" TEXT,
    "content" TEXT,
    "startDate" TEXT,
    "endDate" TEXT,
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "openCount" INTEGER NOT NULL DEFAULT 0,
    "clickCount" INTEGER NOT NULL DEFAULT 0,
    "conversionCount" INTEGER NOT NULL DEFAULT 0,
    "budget" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "LoyaltyTransaction" (
    "id" TEXT NOT NULL,
    "guestId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "description" TEXT,
    "reference" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "LoyaltyTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CompetitorRate" (
    "id" TEXT NOT NULL,
    "competitorName" TEXT NOT NULL,
    "roomType" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "rate" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'NPR',
    "source" TEXT NOT NULL DEFAULT 'manual',
    "occupancyPct" DOUBLE PRECISION,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "CompetitorRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ShiftAssignment" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',
    "date" TIMESTAMP(3) NOT NULL,
    "shiftType" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShiftAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Department" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "headId" TEXT,
    "parentId" TEXT,
    "budget" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "Department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "GoodsReceivedNote" (
    "id" TEXT NOT NULL,
    "grnNumber" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',
    "receivedDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receivedBy" TEXT,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GoodsReceivedNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "GoodsReceivedNoteLine" (
    "id" TEXT NOT NULL,
    "grnId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',
    "inventoryItemId" TEXT NOT NULL,
    "orderedQty" INTEGER NOT NULL,
    "receivedQty" INTEGER NOT NULL,
    "acceptedQty" INTEGER NOT NULL,
    "rejectedQty" INTEGER NOT NULL DEFAULT 0,
    "rejectionReason" TEXT,
    "unitPrice" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "GoodsReceivedNoteLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "DepreciationEntry" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',
    "period" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "method" TEXT NOT NULL,
    "bookValueBefore" DOUBLE PRECISION NOT NULL,
    "bookValueAfter" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DepreciationEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "StaffAnnouncement" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'general',
    "department" TEXT,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "expiresAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "StaffAnnouncement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "StaffDocument" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'other',
    "fileUrl" TEXT,
    "fileType" TEXT,
    "fileSize" INTEGER,
    "expiryDate" TIMESTAMP(3),
    "uploadedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "StaffDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "StaffShift" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#0ea5e9',
    "department" TEXT,
    "breakMinutes" INTEGER NOT NULL DEFAULT 30,
    "isTemplate" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "StaffShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "StaffPerformance" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "attendanceRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "taskCompletion" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "guestRating" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "overallScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "notes" TEXT,
    "reviewedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "StaffPerformance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "FeatureFlag" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "category" TEXT NOT NULL DEFAULT 'general',
    "defaultValue" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "propertyId" TEXT NOT NULL DEFAULT 'prop-001',

    CONSTRAINT "FeatureFlag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ApiKey" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keyPrefix" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "permissions" TEXT NOT NULL,
    "rateLimit" INTEGER NOT NULL DEFAULT 100,
    "ipWhitelist" TEXT,
    "lastUsedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApiKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "WebhookSubscription" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "events" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "headers" TEXT,
    "lastSentAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "failCount" INTEGER NOT NULL DEFAULT 0,
    "propertyId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebhookSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "WebhookDelivery" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "statusCode" INTEGER,
    "response" TEXT,
    "duration" INTEGER,
    "success" BOOLEAN NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebhookDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ManagedSecret" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "integrationType" TEXT NOT NULL,
    "environment" TEXT NOT NULL DEFAULT 'development',
    "propertyId" TEXT,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "currentVersion" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3),
    "lastRotatedAt" TIMESTAMP(3),
    "lastAccessedAt" TIMESTAMP(3),
    "accessCount" INTEGER NOT NULL DEFAULT 0,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ManagedSecret_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ManagedSecretVersion" (
    "id" TEXT NOT NULL,
    "secretId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "wrappedDek" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "authTag" TEXT NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "ManagedSecretVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SecretAccessLog" (
    "id" TEXT NOT NULL,
    "secretId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actorId" TEXT,
    "actorEmail" TEXT,
    "actorRole" TEXT,
    "actorIp" TEXT,
    "userAgent" TEXT,
    "propertyId" TEXT,
    "success" BOOLEAN NOT NULL DEFAULT true,
    "details" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecretAccessLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EncryptionKey" (
    "id" TEXT NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'local',
    "masterKeyRef" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "activatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retiredAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,

    CONSTRAINT "EncryptionKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SystemIncident" (
    "id" TEXT NOT NULL,
    "moduleKey" TEXT NOT NULL,
    "moduleName" TEXT NOT NULL,
    "component" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'high',
    "status" TEXT NOT NULL DEFAULT 'open',
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "errorCode" TEXT,
    "signature" TEXT NOT NULL,
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "suggestions" TEXT NOT NULL DEFAULT '[]',
    "meta" TEXT,
    "propertyId" TEXT,
    "reportedBy" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedBy" TEXT,
    "resolutionNote" TEXT,

    CONSTRAINT "SystemIncident_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "AuthUser_email_key" ON "AuthUser"("email");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AuthUser_role_idx" ON "AuthUser"("role");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AuthUser_active_idx" ON "AuthUser"("active");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "RefreshToken_tokenHash_key" ON "RefreshToken"("tokenHash");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RefreshToken_userId_idx" ON "RefreshToken"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RefreshToken_expiresAt_idx" ON "RefreshToken"("expiresAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RefreshToken_tokenFamilyId_idx" ON "RefreshToken"("tokenFamilyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PasswordReset_tokenHash_key" ON "PasswordReset"("tokenHash");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PasswordReset_userId_idx" ON "PasswordReset"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PasswordReset_expiresAt_idx" ON "PasswordReset"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Property_code_key" ON "Property"("code");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Property_active_idx" ON "Property"("active");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomType_propertyId_idx" ON "RoomType"("propertyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "RoomType_code_propertyId_key" ON "RoomType"("code", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Room_status_idx" ON "Room"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Room_typeId_idx" ON "Room"("typeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Room_propertyId_status_idx" ON "Room"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Room_connectingRoomId_idx" ON "Room"("connectingRoomId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Room_number_propertyId_key" ON "Room"("number", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomRestriction_date_idx" ON "RoomRestriction"("date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomRestriction_roomTypeId_date_idx" ON "RoomRestriction"("roomTypeId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomRestriction_propertyId_date_idx" ON "RoomRestriction"("propertyId", "date");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "RatePlan_code_key" ON "RatePlan"("code");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RatePlan_propertyId_idx" ON "RatePlan"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RatePlan_roomTypeId_idx" ON "RatePlan"("roomTypeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RatePlan_createdById_idx" ON "RatePlan"("createdById");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DailyRate_propertyId_date_idx" ON "DailyRate"("propertyId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DailyRate_createdById_idx" ON "DailyRate"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "DailyRate_ratePlanId_date_key" ON "DailyRate"("ratePlanId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "GuestCategory_propertyId_idx" ON "GuestCategory"("propertyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "GuestCategory_name_propertyId_key" ON "GuestCategory"("name", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Guest_firstName_idx" ON "Guest"("firstName");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Guest_lastName_idx" ON "Guest"("lastName");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Guest_propertyId_idx" ON "Guest"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Guest_email_idx" ON "Guest"("email");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Guest_phone_idx" ON "Guest"("phone");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Guest_vipLevel_idx" ON "Guest"("vipLevel");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Guest_idNumber_idx" ON "Guest"("idNumber");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Reservation_confirmationNo_key" ON "Reservation"("confirmationNo");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reservation_checkIn_idx" ON "Reservation"("checkIn");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reservation_checkOut_idx" ON "Reservation"("checkOut");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reservation_guestId_idx" ON "Reservation"("guestId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reservation_status_checkIn_idx" ON "Reservation"("status", "checkIn");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reservation_status_checkOut_idx" ON "Reservation"("status", "checkOut");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reservation_roomTypeId_idx" ON "Reservation"("roomTypeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reservation_ratePlanId_idx" ON "Reservation"("ratePlanId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reservation_propertyId_status_idx" ON "Reservation"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reservation_propertyId_status_checkIn_idx" ON "Reservation"("propertyId", "status", "checkIn");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reservation_propertyId_status_checkOut_idx" ON "Reservation"("propertyId", "status", "checkOut");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reservation_roomId_status_idx" ON "Reservation"("roomId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reservation_updatedAt_idx" ON "Reservation"("updatedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reservation_source_idx" ON "Reservation"("source");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Folio_guestId_idx" ON "Folio"("guestId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Folio_status_idx" ON "Folio"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Folio_propertyId_status_idx" ON "Folio"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Folio_reservationId_folioType_idx" ON "Folio"("reservationId", "folioType");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FolioTransaction_folioId_idx" ON "FolioTransaction"("folioId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FolioTransaction_createdAt_idx" ON "FolioTransaction"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FolioTransaction_transactionType_idx" ON "FolioTransaction"("transactionType");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FolioTransaction_propertyId_idx" ON "FolioTransaction"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FolioTransaction_journalEntryId_idx" ON "FolioTransaction"("journalEntryId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FolioTransaction_folioId_createdAt_idx" ON "FolioTransaction"("folioId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FolioPayment_folioId_idx" ON "FolioPayment"("folioId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FolioPayment_createdAt_idx" ON "FolioPayment"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FolioPayment_status_idx" ON "FolioPayment"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FolioPayment_propertyId_idx" ON "FolioPayment"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Outlet_propertyId_idx" ON "Outlet"("propertyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Outlet_code_propertyId_key" ON "Outlet"("code", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaxConfiguration_propertyId_idx" ON "TaxConfiguration"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaxConfiguration_outletId_idx" ON "TaxConfiguration"("outletId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MenuItem_propertyId_idx" ON "MenuItem"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MenuItem_outletId_idx" ON "MenuItem"("outletId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MenuItem_category_idx" ON "MenuItem"("category");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MenuItem_available_idx" ON "MenuItem"("available");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MenuItem_recipeId_idx" ON "MenuItem"("recipeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosOrder_status_idx" ON "PosOrder"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosOrder_createdAt_idx" ON "PosOrder"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosOrder_outletId_idx" ON "PosOrder"("outletId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosOrder_billNo_idx" ON "PosOrder"("billNo");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosOrder_reservationId_idx" ON "PosOrder"("reservationId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosOrder_folioId_idx" ON "PosOrder"("folioId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosOrder_eventId_idx" ON "PosOrder"("eventId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosOrder_propertyId_status_idx" ON "PosOrder"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosOrder_propertyId_createdAt_idx" ON "PosOrder"("propertyId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosOrder_propertyId_settledAt_idx" ON "PosOrder"("propertyId", "settledAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosPayment_orderId_idx" ON "PosPayment"("orderId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosPayment_method_idx" ON "PosPayment"("method");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosPayment_status_idx" ON "PosPayment"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosPayment_propertyId_createdAt_idx" ON "PosPayment"("propertyId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosPayment_propertyId_method_createdAt_idx" ON "PosPayment"("propertyId", "method", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OrderItem_orderId_idx" ON "OrderItem"("orderId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OrderItem_menuItemId_idx" ON "OrderItem"("menuItemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OrderItem_status_idx" ON "OrderItem"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OrderItem_propertyId_orderId_idx" ON "OrderItem"("propertyId", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PosSetting_propertyId_key" ON "PosSetting"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosTable_propertyId_idx" ON "PosTable"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosTable_outletId_idx" ON "PosTable"("outletId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PosTable_outletId_number_key" ON "PosTable"("outletId", "number");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosReservation_propertyId_reservedAt_idx" ON "PosReservation"("propertyId", "reservedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosReservation_status_idx" ON "PosReservation"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosReservation_outletId_idx" ON "PosReservation"("outletId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosCompany_propertyId_idx" ON "PosCompany"("propertyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PosCompany_propertyId_name_key" ON "PosCompany"("propertyId", "name");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosDeliveryPerson_propertyId_idx" ON "PosDeliveryPerson"("propertyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PosDeliveryPerson_propertyId_name_key" ON "PosDeliveryPerson"("propertyId", "name");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosActivity_orderId_idx" ON "PosActivity"("orderId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosActivity_action_idx" ON "PosActivity"("action");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosActivity_propertyId_createdAt_idx" ON "PosActivity"("propertyId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WastageLog_propertyId_idx" ON "WastageLog"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WastageLog_outletId_idx" ON "WastageLog"("outletId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WastageLog_category_idx" ON "WastageLog"("category");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WastageLog_reason_idx" ON "WastageLog"("reason");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WastageLog_createdAt_idx" ON "WastageLog"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WastageLog_propertyId_createdAt_idx" ON "WastageLog"("propertyId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HkTask_status_idx" ON "HkTask"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HkTask_roomId_idx" ON "HkTask"("roomId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HkTask_propertyId_status_idx" ON "HkTask"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HkTask_assignedTo_idx" ON "HkTask"("assignedTo");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HkTask_scheduledTime_idx" ON "HkTask"("scheduledTime");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HkTask_taskType_idx" ON "HkTask"("taskType");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HkInspectionAudit_propertyId_idx" ON "HkInspectionAudit"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HkInspectionAudit_hkTaskId_idx" ON "HkInspectionAudit"("hkTaskId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HkInspectionAudit_roomId_idx" ON "HkInspectionAudit"("roomId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LostFound_propertyId_idx" ON "LostFound"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LostFound_status_idx" ON "LostFound"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LostFound_category_idx" ON "LostFound"("category");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LostFound_roomId_idx" ON "LostFound"("roomId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LostFound_foundDate_idx" ON "LostFound"("foundDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HkWorkFlow_status_idx" ON "HkWorkFlow"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HkWorkFlow_priority_idx" ON "HkWorkFlow"("priority");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HkWorkFlow_propertyId_status_idx" ON "HkWorkFlow"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HkWorkFlow_roomId_idx" ON "HkWorkFlow"("roomId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HkWorkFlow_requestedDate_idx" ON "HkWorkFlow"("requestedDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HkWorkFlow_assignedTo_idx" ON "HkWorkFlow"("assignedTo");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Event_status_idx" ON "Event"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Event_startDate_idx" ON "Event"("startDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Event_eventType_idx" ON "Event"("eventType");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Event_propertyId_startDate_idx" ON "Event"("propertyId", "startDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Event_endDate_idx" ON "Event"("endDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Employee_department_idx" ON "Employee"("department");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Employee_email_idx" ON "Employee"("email");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Employee_status_idx" ON "Employee"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Employee_propertyId_status_idx" ON "Employee"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Employee_propertyId_department_idx" ON "Employee"("propertyId", "department");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "NightAudit_status_businessDate_idx" ON "NightAudit"("status", "businessDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "NightAudit_propertyId_businessDate_idx" ON "NightAudit"("propertyId", "businessDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CashierShift_sessionNo_idx" ON "CashierShift"("sessionNo");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CashierShift_status_idx" ON "CashierShift"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CashierShift_startDate_idx" ON "CashierShift"("startDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CashierShift_cashierId_idx" ON "CashierShift"("cashierId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CashierShift_propertyId_status_idx" ON "CashierShift"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InventoryItem_propertyId_idx" ON "InventoryItem"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InventoryItem_category_idx" ON "InventoryItem"("category");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InventoryItem_active_idx" ON "InventoryItem"("active");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "InventoryItem_barcode_propertyId_key" ON "InventoryItem"("barcode", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockMovement_inventoryItemId_idx" ON "StockMovement"("inventoryItemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockMovement_type_idx" ON "StockMovement"("type");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockMovement_createdAt_idx" ON "StockMovement"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockMovement_propertyId_idx" ON "StockMovement"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Recipe_category_idx" ON "Recipe"("category");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Recipe_outletId_idx" ON "Recipe"("outletId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Recipe_propertyId_idx" ON "Recipe"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RecipeIngredient_recipeId_idx" ON "RecipeIngredient"("recipeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RecipeIngredient_inventoryItemId_idx" ON "RecipeIngredient"("inventoryItemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RecipeIngredient_propertyId_idx" ON "RecipeIngredient"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WorkOrder_status_idx" ON "WorkOrder"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WorkOrder_priority_idx" ON "WorkOrder"("priority");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WorkOrder_roomId_idx" ON "WorkOrder"("roomId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WorkOrder_createdAt_idx" ON "WorkOrder"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WorkOrder_propertyId_status_idx" ON "WorkOrder"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LedgerAccount_propertyId_idx" ON "LedgerAccount"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LedgerAccount_type_idx" ON "LedgerAccount"("type");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LedgerAccount_active_idx" ON "LedgerAccount"("active");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LedgerAccount_parentId_idx" ON "LedgerAccount"("parentId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "LedgerAccount_code_propertyId_key" ON "LedgerAccount"("code", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalEntry_date_idx" ON "JournalEntry"("date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalEntry_status_idx" ON "JournalEntry"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalEntry_propertyId_status_idx" ON "JournalEntry"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalEntry_propertyId_date_idx" ON "JournalEntry"("propertyId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalEntry_sourceModule_idx" ON "JournalEntry"("sourceModule");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalEntry_sourceId_idx" ON "JournalEntry"("sourceId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalEntryLine_propertyId_idx" ON "JournalEntryLine"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalEntryLine_entryId_idx" ON "JournalEntryLine"("entryId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalEntryLine_accountId_idx" ON "JournalEntryLine"("accountId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalEntryLine_subAccountId_idx" ON "JournalEntryLine"("subAccountId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AccountingPeriod_status_idx" ON "AccountingPeriod"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AccountingPeriod_propertyId_idx" ON "AccountingPeriod"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AccountingPeriod_startDate_idx" ON "AccountingPeriod"("startDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AccountingPeriod_endDate_idx" ON "AccountingPeriod"("endDate");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "AccountingPeriod_period_propertyId_key" ON "AccountingPeriod"("period", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reconciliation_accountId_idx" ON "Reconciliation"("accountId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reconciliation_status_idx" ON "Reconciliation"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reconciliation_propertyId_idx" ON "Reconciliation"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reconciliation_statementDate_idx" ON "Reconciliation"("statementDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Attendance_date_idx" ON "Attendance"("date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Attendance_employeeId_date_idx" ON "Attendance"("employeeId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Attendance_status_idx" ON "Attendance"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Attendance_propertyId_date_idx" ON "Attendance"("propertyId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Attendance_propertyId_status_idx" ON "Attendance"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Payroll_propertyId_idx" ON "Payroll"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Payroll_month_idx" ON "Payroll"("month");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Payroll_status_idx" ON "Payroll"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Payroll_employeeId_month_idx" ON "Payroll"("employeeId", "month");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Vendor_propertyId_idx" ON "Vendor"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Vendor_category_idx" ON "Vendor"("category");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Vendor_status_idx" ON "Vendor"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseOrder_status_idx" ON "PurchaseOrder"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseOrder_vendorId_idx" ON "PurchaseOrder"("vendorId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseOrder_propertyId_status_idx" ON "PurchaseOrder"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseOrder_date_idx" ON "PurchaseOrder"("date");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PurchaseOrder_poNumber_propertyId_key" ON "PurchaseOrder"("poNumber", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Requisition_status_idx" ON "Requisition"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Requisition_department_idx" ON "Requisition"("department");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Requisition_propertyId_status_idx" ON "Requisition"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Requisition_requestDate_idx" ON "Requisition"("requestDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Asset_propertyId_idx" ON "Asset"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Asset_category_idx" ON "Asset"("category");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Asset_status_idx" ON "Asset"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Asset_location_idx" ON "Asset"("location");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SupportTicket_propertyId_idx" ON "SupportTicket"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SupportTicket_status_idx" ON "SupportTicket"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SupportTicket_priority_idx" ON "SupportTicket"("priority");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SupportTicket_assignedTo_idx" ON "SupportTicket"("assignedTo");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "SupportTicket_ticketNo_propertyId_key" ON "SupportTicket"("ticketNo", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomMoveLog_propertyId_idx" ON "RoomMoveLog"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomMoveLog_reservationId_idx" ON "RoomMoveLog"("reservationId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomMoveLog_createdAt_idx" ON "RoomMoveLog"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomMoveLog_fromRoomId_idx" ON "RoomMoveLog"("fromRoomId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomMoveLog_toRoomId_idx" ON "RoomMoveLog"("toRoomId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Channel_propertyId_idx" ON "Channel"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Channel_status_idx" ON "Channel"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Channel_type_idx" ON "Channel"("type");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "BookingContact_reservationId_key" ON "BookingContact"("reservationId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BookingContact_propertyId_idx" ON "BookingContact"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "GuestDocument_propertyId_idx" ON "GuestDocument"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "GuestDocument_reservationId_idx" ON "GuestDocument"("reservationId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "GuestDocument_guestId_idx" ON "GuestDocument"("guestId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomRatePosting_propertyId_idx" ON "RoomRatePosting"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomRatePosting_postingDate_idx" ON "RoomRatePosting"("postingDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomRatePosting_roomId_idx" ON "RoomRatePosting"("roomId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomRatePosting_reservationId_idx" ON "RoomRatePosting"("reservationId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomRatePosting_folioId_idx" ON "RoomRatePosting"("folioId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomRatePosting_status_idx" ON "RoomRatePosting"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomRatePosting_propertyId_status_idx" ON "RoomRatePosting"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoomRatePosting_propertyId_postingDate_idx" ON "RoomRatePosting"("propertyId", "postingDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ActivityLog_userId_idx" ON "ActivityLog"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ActivityLog_createdAt_idx" ON "ActivityLog"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ActivityLog_propertyId_idx" ON "ActivityLog"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ActivityLog_action_idx" ON "ActivityLog"("action");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ActivityLog_module_idx" ON "ActivityLog"("module");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ActivityLog_propertyId_createdAt_idx" ON "ActivityLog"("propertyId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SecurityEvent_type_idx" ON "SecurityEvent"("type");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SecurityEvent_userId_idx" ON "SecurityEvent"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SecurityEvent_createdAt_idx" ON "SecurityEvent"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SecurityEvent_level_idx" ON "SecurityEvent"("level");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SecurityEvent_email_idx" ON "SecurityEvent"("email");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SecurityEvent_ipAddress_idx" ON "SecurityEvent"("ipAddress");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SecurityEvent_type_createdAt_idx" ON "SecurityEvent"("type", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WaitlistEntry_status_idx" ON "WaitlistEntry"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WaitlistEntry_priority_idx" ON "WaitlistEntry"("priority");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WaitlistEntry_checkInDate_idx" ON "WaitlistEntry"("checkInDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WaitlistEntry_propertyId_idx" ON "WaitlistEntry"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WaitlistEntry_roomTypeId_idx" ON "WaitlistEntry"("roomTypeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WakeUpCall_date_idx" ON "WakeUpCall"("date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WakeUpCall_status_idx" ON "WakeUpCall"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WakeUpCall_scheduledTime_idx" ON "WakeUpCall"("scheduledTime");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WakeUpCall_propertyId_idx" ON "WakeUpCall"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WakeUpCall_reservationId_idx" ON "WakeUpCall"("reservationId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WakeUpCall_roomId_idx" ON "WakeUpCall"("roomId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LeaveRequest_status_idx" ON "LeaveRequest"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LeaveRequest_department_idx" ON "LeaveRequest"("department");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LeaveRequest_startDate_idx" ON "LeaveRequest"("startDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LeaveRequest_propertyId_status_idx" ON "LeaveRequest"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LeaveRequest_employeeId_status_idx" ON "LeaveRequest"("employeeId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LeaveRequest_endDate_idx" ON "LeaveRequest"("endDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PerformanceReview_employeeId_idx" ON "PerformanceReview"("employeeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PerformanceReview_department_idx" ON "PerformanceReview"("department");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PerformanceReview_reviewPeriod_idx" ON "PerformanceReview"("reviewPeriod");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PerformanceReview_status_idx" ON "PerformanceReview"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PerformanceReview_propertyId_idx" ON "PerformanceReview"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PerformanceReview_reviewerId_idx" ON "PerformanceReview"("reviewerId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TrainingSession_status_idx" ON "TrainingSession"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TrainingSession_category_idx" ON "TrainingSession"("category");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TrainingSession_date_idx" ON "TrainingSession"("date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TrainingSession_propertyId_idx" ON "TrainingSession"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TrainingEnrollment_sessionId_idx" ON "TrainingEnrollment"("sessionId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TrainingEnrollment_propertyId_idx" ON "TrainingEnrollment"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TrainingEnrollment_status_idx" ON "TrainingEnrollment"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TrainingEnrollment_employeeId_status_idx" ON "TrainingEnrollment"("employeeId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ShiftExchange_status_idx" ON "ShiftExchange"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ShiftExchange_requesterId_idx" ON "ShiftExchange"("requesterId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ShiftExchange_requesterDept_idx" ON "ShiftExchange"("requesterDept");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ShiftExchange_exchangeDate_idx" ON "ShiftExchange"("exchangeDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ShiftExchange_propertyId_idx" ON "ShiftExchange"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ShiftExchange_targetId_idx" ON "ShiftExchange"("targetId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JobPosting_status_idx" ON "JobPosting"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JobPosting_department_idx" ON "JobPosting"("department");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JobPosting_propertyId_idx" ON "JobPosting"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JobApplication_postingId_idx" ON "JobApplication"("postingId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JobApplication_status_idx" ON "JobApplication"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JobApplication_propertyId_idx" ON "JobApplication"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Budget_fiscalYear_idx" ON "Budget"("fiscalYear");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Budget_department_idx" ON "Budget"("department");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Budget_status_idx" ON "Budget"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Budget_propertyId_idx" ON "Budget"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Budget_accountId_idx" ON "Budget"("accountId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Invoice_status_idx" ON "Invoice"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Invoice_type_idx" ON "Invoice"("type");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Invoice_date_idx" ON "Invoice"("date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Invoice_propertyId_status_idx" ON "Invoice"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Invoice_dueDate_idx" ON "Invoice"("dueDate");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Invoice_invoiceNumber_propertyId_key" ON "Invoice"("invoiceNumber", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InvoiceLineItem_invoiceId_idx" ON "InvoiceLineItem"("invoiceId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InvoiceLineItem_propertyId_idx" ON "InvoiceLineItem"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaxReturn_propertyId_idx" ON "TaxReturn"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaxReturn_status_idx" ON "TaxReturn"("status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "TaxReturn_period_propertyId_key" ON "TaxReturn"("period", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaxDeduction_propertyId_idx" ON "TaxDeduction"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaxDeduction_period_idx" ON "TaxDeduction"("period");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaxDeduction_deposited_idx" ON "TaxDeduction"("deposited");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CostCenter_propertyId_idx" ON "CostCenter"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CostCenter_type_idx" ON "CostCenter"("type");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CostCenter_active_idx" ON "CostCenter"("active");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CostCenter_department_idx" ON "CostCenter"("department");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "CostCenter_code_propertyId_key" ON "CostCenter"("code", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CostAllocation_propertyId_idx" ON "CostAllocation"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CostAllocation_costCenterId_idx" ON "CostAllocation"("costCenterId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CostAllocation_accountId_idx" ON "CostAllocation"("accountId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CostAllocation_journalLineId_idx" ON "CostAllocation"("journalLineId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmployeeDocument_propertyId_idx" ON "EmployeeDocument"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmployeeDocument_employeeId_idx" ON "EmployeeDocument"("employeeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Grievance_propertyId_idx" ON "Grievance"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Grievance_propertyId_status_idx" ON "Grievance"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Grievance_status_idx" ON "Grievance"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Grievance_type_idx" ON "Grievance"("type");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Grievance_priority_idx" ON "Grievance"("priority");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Grievance_raisedById_idx" ON "Grievance"("raisedById");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Grievance_assignedToId_idx" ON "Grievance"("assignedToId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Grievance_resolvedById_idx" ON "Grievance"("resolvedById");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Grievance_grievanceNumber_propertyId_key" ON "Grievance"("grievanceNumber", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DisciplinaryAction_propertyId_idx" ON "DisciplinaryAction"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DisciplinaryAction_employeeId_idx" ON "DisciplinaryAction"("employeeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DisciplinaryAction_grievanceId_idx" ON "DisciplinaryAction"("grievanceId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DisciplinaryAction_status_idx" ON "DisciplinaryAction"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DisciplinaryAction_issuedById_idx" ON "DisciplinaryAction"("issuedById");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DisciplinaryAction_propertyId_status_idx" ON "DisciplinaryAction"("propertyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OvertimeEntry_employeeId_idx" ON "OvertimeEntry"("employeeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OvertimeEntry_date_idx" ON "OvertimeEntry"("date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OvertimeEntry_status_idx" ON "OvertimeEntry"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OvertimeEntry_propertyId_idx" ON "OvertimeEntry"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SalaryStructure_propertyId_idx" ON "SalaryStructure"("propertyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "SalaryStructure_employeeId_propertyId_key" ON "SalaryStructure"("employeeId", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BenefitPlan_type_idx" ON "BenefitPlan"("type");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BenefitPlan_status_idx" ON "BenefitPlan"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BenefitPlan_propertyId_idx" ON "BenefitPlan"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DeductionType_type_idx" ON "DeductionType"("type");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DeductionType_active_idx" ON "DeductionType"("active");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DeductionType_propertyId_idx" ON "DeductionType"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmployeeBenefit_employeeId_idx" ON "EmployeeBenefit"("employeeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmployeeBenefit_propertyId_idx" ON "EmployeeBenefit"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmployeeDeduction_employeeId_idx" ON "EmployeeDeduction"("employeeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmployeeDeduction_propertyId_idx" ON "EmployeeDeduction"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FixedAsset_category_idx" ON "FixedAsset"("category");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FixedAsset_status_idx" ON "FixedAsset"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FixedAsset_location_idx" ON "FixedAsset"("location");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FixedAsset_condition_idx" ON "FixedAsset"("condition");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FixedAsset_propertyId_idx" ON "FixedAsset"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FixedAsset_glAccountId_idx" ON "FixedAsset"("glAccountId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AssetConditionLog_assetId_idx" ON "AssetConditionLog"("assetId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AssetConditionLog_propertyId_idx" ON "AssetConditionLog"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AssetConditionLog_toCondition_idx" ON "AssetConditionLog"("toCondition");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AssetConditionLog_createdAt_idx" ON "AssetConditionLog"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AssetDisposal_assetId_idx" ON "AssetDisposal"("assetId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AssetDisposal_disposalDate_idx" ON "AssetDisposal"("disposalDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AssetDisposal_propertyId_idx" ON "AssetDisposal"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankAccount_status_idx" ON "BankAccount"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankAccount_bankName_idx" ON "BankAccount"("bankName");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankAccount_propertyId_idx" ON "BankAccount"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankAccount_glAccountId_idx" ON "BankAccount"("glAccountId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "BankAccount_accountNumber_propertyId_key" ON "BankAccount"("accountNumber", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankTransaction_bankAccountId_idx" ON "BankTransaction"("bankAccountId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankTransaction_date_idx" ON "BankTransaction"("date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankTransaction_type_idx" ON "BankTransaction"("type");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankTransaction_status_idx" ON "BankTransaction"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankTransaction_propertyId_idx" ON "BankTransaction"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankTransfer_fromAccountId_idx" ON "BankTransfer"("fromAccountId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankTransfer_toAccountId_idx" ON "BankTransfer"("toAccountId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankTransfer_date_idx" ON "BankTransfer"("date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankTransfer_propertyId_idx" ON "BankTransfer"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankTransfer_status_idx" ON "BankTransfer"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProfitCenter_period_idx" ON "ProfitCenter"("period");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProfitCenter_active_idx" ON "ProfitCenter"("active");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProfitCenter_propertyId_idx" ON "ProfitCenter"("propertyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ProfitCenter_code_propertyId_key" ON "ProfitCenter"("code", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SystemSetting_propertyId_idx" ON "SystemSetting"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SystemSetting_category_idx" ON "SystemSetting"("category");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SystemSetting_propertyId_category_idx" ON "SystemSetting"("propertyId", "category");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "SystemSetting_key_propertyId_key" ON "SystemSetting"("key", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Campaign_status_idx" ON "Campaign"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Campaign_type_idx" ON "Campaign"("type");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Campaign_propertyId_idx" ON "Campaign"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LoyaltyTransaction_guestId_idx" ON "LoyaltyTransaction"("guestId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LoyaltyTransaction_type_idx" ON "LoyaltyTransaction"("type");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LoyaltyTransaction_createdAt_idx" ON "LoyaltyTransaction"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LoyaltyTransaction_propertyId_idx" ON "LoyaltyTransaction"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CompetitorRate_date_idx" ON "CompetitorRate"("date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CompetitorRate_competitorName_idx" ON "CompetitorRate"("competitorName");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CompetitorRate_propertyId_idx" ON "CompetitorRate"("propertyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "CompetitorRate_competitorName_roomType_date_propertyId_key" ON "CompetitorRate"("competitorName", "roomType", "date", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ShiftAssignment_date_idx" ON "ShiftAssignment"("date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ShiftAssignment_propertyId_idx" ON "ShiftAssignment"("propertyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ShiftAssignment_employeeId_date_key" ON "ShiftAssignment"("employeeId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Department_active_idx" ON "Department"("active");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Department_propertyId_idx" ON "Department"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Department_headId_idx" ON "Department"("headId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Department_parentId_idx" ON "Department"("parentId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Department_name_propertyId_key" ON "Department"("name", "propertyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Department_code_propertyId_key" ON "Department"("code", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "GoodsReceivedNote_purchaseOrderId_idx" ON "GoodsReceivedNote"("purchaseOrderId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "GoodsReceivedNote_status_idx" ON "GoodsReceivedNote"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "GoodsReceivedNote_propertyId_idx" ON "GoodsReceivedNote"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "GoodsReceivedNote_receivedDate_idx" ON "GoodsReceivedNote"("receivedDate");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "GoodsReceivedNote_grnNumber_propertyId_key" ON "GoodsReceivedNote"("grnNumber", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "GoodsReceivedNoteLine_grnId_idx" ON "GoodsReceivedNoteLine"("grnId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "GoodsReceivedNoteLine_inventoryItemId_idx" ON "GoodsReceivedNoteLine"("inventoryItemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "GoodsReceivedNoteLine_propertyId_idx" ON "GoodsReceivedNoteLine"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DepreciationEntry_period_idx" ON "DepreciationEntry"("period");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DepreciationEntry_propertyId_idx" ON "DepreciationEntry"("propertyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "DepreciationEntry_assetId_period_key" ON "DepreciationEntry"("assetId", "period");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StaffAnnouncement_active_pinned_idx" ON "StaffAnnouncement"("active", "pinned");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StaffAnnouncement_department_idx" ON "StaffAnnouncement"("department");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StaffAnnouncement_propertyId_idx" ON "StaffAnnouncement"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StaffDocument_employeeId_idx" ON "StaffDocument"("employeeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StaffDocument_category_idx" ON "StaffDocument"("category");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StaffDocument_expiryDate_idx" ON "StaffDocument"("expiryDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StaffDocument_propertyId_idx" ON "StaffDocument"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StaffShift_department_idx" ON "StaffShift"("department");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StaffShift_propertyId_idx" ON "StaffShift"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StaffPerformance_period_idx" ON "StaffPerformance"("period");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StaffPerformance_propertyId_idx" ON "StaffPerformance"("propertyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "StaffPerformance_employeeId_period_key" ON "StaffPerformance"("employeeId", "period");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FeatureFlag_category_idx" ON "FeatureFlag"("category");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FeatureFlag_enabled_idx" ON "FeatureFlag"("enabled");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FeatureFlag_propertyId_idx" ON "FeatureFlag"("propertyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "FeatureFlag_key_propertyId_key" ON "FeatureFlag"("key", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ApiKey_active_idx" ON "ApiKey"("active");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ApiKey_keyHash_idx" ON "ApiKey"("keyHash");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WebhookSubscription_active_idx" ON "WebhookSubscription"("active");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WebhookSubscription_propertyId_idx" ON "WebhookSubscription"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WebhookDelivery_subscriptionId_idx" ON "WebhookDelivery"("subscriptionId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WebhookDelivery_createdAt_idx" ON "WebhookDelivery"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WebhookDelivery_event_idx" ON "WebhookDelivery"("event");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ManagedSecret_propertyId_idx" ON "ManagedSecret"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ManagedSecret_environment_idx" ON "ManagedSecret"("environment");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ManagedSecret_status_idx" ON "ManagedSecret"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ManagedSecret_integrationType_idx" ON "ManagedSecret"("integrationType");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ManagedSecret_slug_environment_propertyId_key" ON "ManagedSecret"("slug", "environment", "propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ManagedSecretVersion_secretId_idx" ON "ManagedSecretVersion"("secretId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ManagedSecretVersion_keyVersion_idx" ON "ManagedSecretVersion"("keyVersion");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ManagedSecretVersion_secretId_version_key" ON "ManagedSecretVersion"("secretId", "version");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SecretAccessLog_secretId_createdAt_idx" ON "SecretAccessLog"("secretId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SecretAccessLog_actorEmail_success_createdAt_idx" ON "SecretAccessLog"("actorEmail", "success", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SecretAccessLog_createdAt_idx" ON "SecretAccessLog"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "EncryptionKey_keyVersion_key" ON "EncryptionKey"("keyVersion");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EncryptionKey_status_idx" ON "EncryptionKey"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SystemIncident_status_occurredAt_idx" ON "SystemIncident"("status", "occurredAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SystemIncident_moduleKey_signature_idx" ON "SystemIncident"("moduleKey", "signature");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SystemIncident_component_occurredAt_idx" ON "SystemIncident"("component", "occurredAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SystemIncident_occurredAt_idx" ON "SystemIncident"("occurredAt");

-- AddForeignKey
ALTER TABLE "RefreshToken" DROP CONSTRAINT IF EXISTS "RefreshToken_userId_fkey";

ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AuthUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasswordReset" DROP CONSTRAINT IF EXISTS "PasswordReset_userId_fkey";

ALTER TABLE "PasswordReset" ADD CONSTRAINT "PasswordReset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AuthUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomType" DROP CONSTRAINT IF EXISTS "RoomType_propertyId_fkey";

ALTER TABLE "RoomType" ADD CONSTRAINT "RoomType_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Room" DROP CONSTRAINT IF EXISTS "Room_typeId_fkey";

ALTER TABLE "Room" ADD CONSTRAINT "Room_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "RoomType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Room" DROP CONSTRAINT IF EXISTS "Room_propertyId_fkey";

ALTER TABLE "Room" ADD CONSTRAINT "Room_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomRestriction" DROP CONSTRAINT IF EXISTS "RoomRestriction_propertyId_fkey";

ALTER TABLE "RoomRestriction" ADD CONSTRAINT "RoomRestriction_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomRestriction" DROP CONSTRAINT IF EXISTS "RoomRestriction_roomTypeId_fkey";

ALTER TABLE "RoomRestriction" ADD CONSTRAINT "RoomRestriction_roomTypeId_fkey" FOREIGN KEY ("roomTypeId") REFERENCES "RoomType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RatePlan" DROP CONSTRAINT IF EXISTS "RatePlan_propertyId_fkey";

ALTER TABLE "RatePlan" ADD CONSTRAINT "RatePlan_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RatePlan" DROP CONSTRAINT IF EXISTS "RatePlan_roomTypeId_fkey";

ALTER TABLE "RatePlan" ADD CONSTRAINT "RatePlan_roomTypeId_fkey" FOREIGN KEY ("roomTypeId") REFERENCES "RoomType"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyRate" DROP CONSTRAINT IF EXISTS "DailyRate_propertyId_fkey";

ALTER TABLE "DailyRate" ADD CONSTRAINT "DailyRate_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyRate" DROP CONSTRAINT IF EXISTS "DailyRate_ratePlanId_fkey";

ALTER TABLE "DailyRate" ADD CONSTRAINT "DailyRate_ratePlanId_fkey" FOREIGN KEY ("ratePlanId") REFERENCES "RatePlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestCategory" DROP CONSTRAINT IF EXISTS "GuestCategory_propertyId_fkey";

ALTER TABLE "GuestCategory" ADD CONSTRAINT "GuestCategory_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Guest" DROP CONSTRAINT IF EXISTS "Guest_propertyId_fkey";

ALTER TABLE "Guest" ADD CONSTRAINT "Guest_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" DROP CONSTRAINT IF EXISTS "Reservation_propertyId_fkey";

ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" DROP CONSTRAINT IF EXISTS "Reservation_guestId_fkey";

ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" DROP CONSTRAINT IF EXISTS "Reservation_roomId_fkey";

ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" DROP CONSTRAINT IF EXISTS "Reservation_roomTypeId_fkey";

ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_roomTypeId_fkey" FOREIGN KEY ("roomTypeId") REFERENCES "RoomType"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" DROP CONSTRAINT IF EXISTS "Reservation_ratePlanId_fkey";

ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_ratePlanId_fkey" FOREIGN KEY ("ratePlanId") REFERENCES "RatePlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Folio" DROP CONSTRAINT IF EXISTS "Folio_propertyId_fkey";

ALTER TABLE "Folio" ADD CONSTRAINT "Folio_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Folio" DROP CONSTRAINT IF EXISTS "Folio_reservationId_fkey";

ALTER TABLE "Folio" ADD CONSTRAINT "Folio_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Folio" DROP CONSTRAINT IF EXISTS "Folio_guestId_fkey";

ALTER TABLE "Folio" ADD CONSTRAINT "Folio_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FolioTransaction" DROP CONSTRAINT IF EXISTS "FolioTransaction_propertyId_fkey";

ALTER TABLE "FolioTransaction" ADD CONSTRAINT "FolioTransaction_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FolioTransaction" DROP CONSTRAINT IF EXISTS "FolioTransaction_folioId_fkey";

ALTER TABLE "FolioTransaction" ADD CONSTRAINT "FolioTransaction_folioId_fkey" FOREIGN KEY ("folioId") REFERENCES "Folio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FolioPayment" DROP CONSTRAINT IF EXISTS "FolioPayment_propertyId_fkey";

ALTER TABLE "FolioPayment" ADD CONSTRAINT "FolioPayment_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FolioPayment" DROP CONSTRAINT IF EXISTS "FolioPayment_folioId_fkey";

ALTER TABLE "FolioPayment" ADD CONSTRAINT "FolioPayment_folioId_fkey" FOREIGN KEY ("folioId") REFERENCES "Folio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Outlet" DROP CONSTRAINT IF EXISTS "Outlet_propertyId_fkey";

ALTER TABLE "Outlet" ADD CONSTRAINT "Outlet_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaxConfiguration" DROP CONSTRAINT IF EXISTS "TaxConfiguration_propertyId_fkey";

ALTER TABLE "TaxConfiguration" ADD CONSTRAINT "TaxConfiguration_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaxConfiguration" DROP CONSTRAINT IF EXISTS "TaxConfiguration_outletId_fkey";

ALTER TABLE "TaxConfiguration" ADD CONSTRAINT "TaxConfiguration_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MenuItem" DROP CONSTRAINT IF EXISTS "MenuItem_propertyId_fkey";

ALTER TABLE "MenuItem" ADD CONSTRAINT "MenuItem_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MenuItem" DROP CONSTRAINT IF EXISTS "MenuItem_outletId_fkey";

ALTER TABLE "MenuItem" ADD CONSTRAINT "MenuItem_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MenuItem" DROP CONSTRAINT IF EXISTS "MenuItem_recipeId_fkey";

ALTER TABLE "MenuItem" ADD CONSTRAINT "MenuItem_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "Recipe"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_companyId_fkey";

ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "PosCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_deliveryPersonId_fkey";

ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_deliveryPersonId_fkey" FOREIGN KEY ("deliveryPersonId") REFERENCES "PosDeliveryPerson"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_propertyId_fkey";

ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_outletId_fkey";

ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_reservationId_fkey";

ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_folioId_fkey";

ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_folioId_fkey" FOREIGN KEY ("folioId") REFERENCES "Folio"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosPayment" DROP CONSTRAINT IF EXISTS "PosPayment_propertyId_fkey";

ALTER TABLE "PosPayment" ADD CONSTRAINT "PosPayment_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosPayment" DROP CONSTRAINT IF EXISTS "PosPayment_orderId_fkey";

ALTER TABLE "PosPayment" ADD CONSTRAINT "PosPayment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PosOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" DROP CONSTRAINT IF EXISTS "OrderItem_propertyId_fkey";

ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" DROP CONSTRAINT IF EXISTS "OrderItem_orderId_fkey";

ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PosOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" DROP CONSTRAINT IF EXISTS "OrderItem_menuItemId_fkey";

ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "MenuItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSetting" DROP CONSTRAINT IF EXISTS "PosSetting_propertyId_fkey";

ALTER TABLE "PosSetting" ADD CONSTRAINT "PosSetting_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosTable" DROP CONSTRAINT IF EXISTS "PosTable_propertyId_fkey";

ALTER TABLE "PosTable" ADD CONSTRAINT "PosTable_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosTable" DROP CONSTRAINT IF EXISTS "PosTable_outletId_fkey";

ALTER TABLE "PosTable" ADD CONSTRAINT "PosTable_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReservation" DROP CONSTRAINT IF EXISTS "PosReservation_propertyId_fkey";

ALTER TABLE "PosReservation" ADD CONSTRAINT "PosReservation_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReservation" DROP CONSTRAINT IF EXISTS "PosReservation_outletId_fkey";

ALTER TABLE "PosReservation" ADD CONSTRAINT "PosReservation_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCompany" DROP CONSTRAINT IF EXISTS "PosCompany_propertyId_fkey";

ALTER TABLE "PosCompany" ADD CONSTRAINT "PosCompany_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosDeliveryPerson" DROP CONSTRAINT IF EXISTS "PosDeliveryPerson_propertyId_fkey";

ALTER TABLE "PosDeliveryPerson" ADD CONSTRAINT "PosDeliveryPerson_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosActivity" DROP CONSTRAINT IF EXISTS "PosActivity_propertyId_fkey";

ALTER TABLE "PosActivity" ADD CONSTRAINT "PosActivity_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WastageLog" DROP CONSTRAINT IF EXISTS "WastageLog_propertyId_fkey";

ALTER TABLE "WastageLog" ADD CONSTRAINT "WastageLog_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WastageLog" DROP CONSTRAINT IF EXISTS "WastageLog_outletId_fkey";

ALTER TABLE "WastageLog" ADD CONSTRAINT "WastageLog_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HkTask" DROP CONSTRAINT IF EXISTS "HkTask_propertyId_fkey";

ALTER TABLE "HkTask" ADD CONSTRAINT "HkTask_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HkTask" DROP CONSTRAINT IF EXISTS "HkTask_roomId_fkey";

ALTER TABLE "HkTask" ADD CONSTRAINT "HkTask_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HkInspectionAudit" DROP CONSTRAINT IF EXISTS "HkInspectionAudit_propertyId_fkey";

ALTER TABLE "HkInspectionAudit" ADD CONSTRAINT "HkInspectionAudit_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HkInspectionAudit" DROP CONSTRAINT IF EXISTS "HkInspectionAudit_hkTaskId_fkey";

ALTER TABLE "HkInspectionAudit" ADD CONSTRAINT "HkInspectionAudit_hkTaskId_fkey" FOREIGN KEY ("hkTaskId") REFERENCES "HkTask"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HkInspectionAudit" DROP CONSTRAINT IF EXISTS "HkInspectionAudit_roomId_fkey";

ALTER TABLE "HkInspectionAudit" ADD CONSTRAINT "HkInspectionAudit_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LostFound" DROP CONSTRAINT IF EXISTS "LostFound_propertyId_fkey";

ALTER TABLE "LostFound" ADD CONSTRAINT "LostFound_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HkWorkFlow" DROP CONSTRAINT IF EXISTS "HkWorkFlow_propertyId_fkey";

ALTER TABLE "HkWorkFlow" ADD CONSTRAINT "HkWorkFlow_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HkWorkFlow" DROP CONSTRAINT IF EXISTS "HkWorkFlow_roomId_fkey";

ALTER TABLE "HkWorkFlow" ADD CONSTRAINT "HkWorkFlow_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Event" DROP CONSTRAINT IF EXISTS "Event_propertyId_fkey";

ALTER TABLE "Event" ADD CONSTRAINT "Event_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Employee" DROP CONSTRAINT IF EXISTS "Employee_propertyId_fkey";

ALTER TABLE "Employee" ADD CONSTRAINT "Employee_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NightAudit" DROP CONSTRAINT IF EXISTS "NightAudit_propertyId_fkey";

ALTER TABLE "NightAudit" ADD CONSTRAINT "NightAudit_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashierShift" DROP CONSTRAINT IF EXISTS "CashierShift_propertyId_fkey";

ALTER TABLE "CashierShift" ADD CONSTRAINT "CashierShift_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashierShift" DROP CONSTRAINT IF EXISTS "CashierShift_cashierId_fkey";

ALTER TABLE "CashierShift" ADD CONSTRAINT "CashierShift_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryItem" DROP CONSTRAINT IF EXISTS "InventoryItem_propertyId_fkey";

ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" DROP CONSTRAINT IF EXISTS "StockMovement_propertyId_fkey";

ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" DROP CONSTRAINT IF EXISTS "StockMovement_inventoryItemId_fkey";

ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recipe" DROP CONSTRAINT IF EXISTS "Recipe_propertyId_fkey";

ALTER TABLE "Recipe" ADD CONSTRAINT "Recipe_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recipe" DROP CONSTRAINT IF EXISTS "Recipe_outletId_fkey";

ALTER TABLE "Recipe" ADD CONSTRAINT "Recipe_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecipeIngredient" DROP CONSTRAINT IF EXISTS "RecipeIngredient_propertyId_fkey";

ALTER TABLE "RecipeIngredient" ADD CONSTRAINT "RecipeIngredient_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecipeIngredient" DROP CONSTRAINT IF EXISTS "RecipeIngredient_recipeId_fkey";

ALTER TABLE "RecipeIngredient" ADD CONSTRAINT "RecipeIngredient_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "Recipe"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecipeIngredient" DROP CONSTRAINT IF EXISTS "RecipeIngredient_inventoryItemId_fkey";

ALTER TABLE "RecipeIngredient" ADD CONSTRAINT "RecipeIngredient_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrder" DROP CONSTRAINT IF EXISTS "WorkOrder_propertyId_fkey";

ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrder" DROP CONSTRAINT IF EXISTS "WorkOrder_roomId_fkey";

ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerAccount" DROP CONSTRAINT IF EXISTS "LedgerAccount_propertyId_fkey";

ALTER TABLE "LedgerAccount" ADD CONSTRAINT "LedgerAccount_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerAccount" DROP CONSTRAINT IF EXISTS "LedgerAccount_parentId_fkey";

ALTER TABLE "LedgerAccount" ADD CONSTRAINT "LedgerAccount_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "JournalEntry" DROP CONSTRAINT IF EXISTS "JournalEntry_propertyId_fkey";

ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntryLine" DROP CONSTRAINT IF EXISTS "JournalEntryLine_propertyId_fkey";

ALTER TABLE "JournalEntryLine" ADD CONSTRAINT "JournalEntryLine_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntryLine" DROP CONSTRAINT IF EXISTS "JournalEntryLine_entryId_fkey";

ALTER TABLE "JournalEntryLine" ADD CONSTRAINT "JournalEntryLine_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "JournalEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntryLine" DROP CONSTRAINT IF EXISTS "JournalEntryLine_accountId_fkey";

ALTER TABLE "JournalEntryLine" ADD CONSTRAINT "JournalEntryLine_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntryLine" DROP CONSTRAINT IF EXISTS "JournalEntryLine_subAccountId_fkey";

ALTER TABLE "JournalEntryLine" ADD CONSTRAINT "JournalEntryLine_subAccountId_fkey" FOREIGN KEY ("subAccountId") REFERENCES "LedgerAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountingPeriod" DROP CONSTRAINT IF EXISTS "AccountingPeriod_propertyId_fkey";

ALTER TABLE "AccountingPeriod" ADD CONSTRAINT "AccountingPeriod_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reconciliation" DROP CONSTRAINT IF EXISTS "Reconciliation_propertyId_fkey";

ALTER TABLE "Reconciliation" ADD CONSTRAINT "Reconciliation_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" DROP CONSTRAINT IF EXISTS "Attendance_propertyId_fkey";

ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payroll" DROP CONSTRAINT IF EXISTS "Payroll_propertyId_fkey";

ALTER TABLE "Payroll" ADD CONSTRAINT "Payroll_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vendor" DROP CONSTRAINT IF EXISTS "Vendor_propertyId_fkey";

ALTER TABLE "Vendor" ADD CONSTRAINT "Vendor_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" DROP CONSTRAINT IF EXISTS "PurchaseOrder_propertyId_fkey";

ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Requisition" DROP CONSTRAINT IF EXISTS "Requisition_propertyId_fkey";

ALTER TABLE "Requisition" ADD CONSTRAINT "Requisition_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Asset" DROP CONSTRAINT IF EXISTS "Asset_propertyId_fkey";

ALTER TABLE "Asset" ADD CONSTRAINT "Asset_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicket" DROP CONSTRAINT IF EXISTS "SupportTicket_propertyId_fkey";

ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomMoveLog" DROP CONSTRAINT IF EXISTS "RoomMoveLog_propertyId_fkey";

ALTER TABLE "RoomMoveLog" ADD CONSTRAINT "RoomMoveLog_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Channel" DROP CONSTRAINT IF EXISTS "Channel_propertyId_fkey";

ALTER TABLE "Channel" ADD CONSTRAINT "Channel_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BookingContact" DROP CONSTRAINT IF EXISTS "BookingContact_propertyId_fkey";

ALTER TABLE "BookingContact" ADD CONSTRAINT "BookingContact_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BookingContact" DROP CONSTRAINT IF EXISTS "BookingContact_reservationId_fkey";

ALTER TABLE "BookingContact" ADD CONSTRAINT "BookingContact_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestDocument" DROP CONSTRAINT IF EXISTS "GuestDocument_propertyId_fkey";

ALTER TABLE "GuestDocument" ADD CONSTRAINT "GuestDocument_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestDocument" DROP CONSTRAINT IF EXISTS "GuestDocument_reservationId_fkey";

ALTER TABLE "GuestDocument" ADD CONSTRAINT "GuestDocument_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomRatePosting" DROP CONSTRAINT IF EXISTS "RoomRatePosting_propertyId_fkey";

ALTER TABLE "RoomRatePosting" ADD CONSTRAINT "RoomRatePosting_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomRatePosting" DROP CONSTRAINT IF EXISTS "RoomRatePosting_reservationId_fkey";

ALTER TABLE "RoomRatePosting" ADD CONSTRAINT "RoomRatePosting_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomRatePosting" DROP CONSTRAINT IF EXISTS "RoomRatePosting_folioId_fkey";

ALTER TABLE "RoomRatePosting" ADD CONSTRAINT "RoomRatePosting_folioId_fkey" FOREIGN KEY ("folioId") REFERENCES "Folio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomRatePosting" DROP CONSTRAINT IF EXISTS "RoomRatePosting_roomId_fkey";

ALTER TABLE "RoomRatePosting" ADD CONSTRAINT "RoomRatePosting_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityLog" DROP CONSTRAINT IF EXISTS "ActivityLog_propertyId_fkey";

ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityLog" DROP CONSTRAINT IF EXISTS "ActivityLog_userId_fkey";

ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AuthUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WaitlistEntry" DROP CONSTRAINT IF EXISTS "WaitlistEntry_propertyId_fkey";

ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "WaitlistEntry_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WakeUpCall" DROP CONSTRAINT IF EXISTS "WakeUpCall_propertyId_fkey";

ALTER TABLE "WakeUpCall" ADD CONSTRAINT "WakeUpCall_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WakeUpCall" DROP CONSTRAINT IF EXISTS "WakeUpCall_reservationId_fkey";

ALTER TABLE "WakeUpCall" ADD CONSTRAINT "WakeUpCall_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WakeUpCall" DROP CONSTRAINT IF EXISTS "WakeUpCall_roomId_fkey";

ALTER TABLE "WakeUpCall" ADD CONSTRAINT "WakeUpCall_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" DROP CONSTRAINT IF EXISTS "LeaveRequest_propertyId_fkey";

ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PerformanceReview" DROP CONSTRAINT IF EXISTS "PerformanceReview_propertyId_fkey";

ALTER TABLE "PerformanceReview" ADD CONSTRAINT "PerformanceReview_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingSession" DROP CONSTRAINT IF EXISTS "TrainingSession_propertyId_fkey";

ALTER TABLE "TrainingSession" ADD CONSTRAINT "TrainingSession_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingEnrollment" DROP CONSTRAINT IF EXISTS "TrainingEnrollment_propertyId_fkey";

ALTER TABLE "TrainingEnrollment" ADD CONSTRAINT "TrainingEnrollment_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShiftExchange" DROP CONSTRAINT IF EXISTS "ShiftExchange_propertyId_fkey";

ALTER TABLE "ShiftExchange" ADD CONSTRAINT "ShiftExchange_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobPosting" DROP CONSTRAINT IF EXISTS "JobPosting_propertyId_fkey";

ALTER TABLE "JobPosting" ADD CONSTRAINT "JobPosting_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobApplication" DROP CONSTRAINT IF EXISTS "JobApplication_propertyId_fkey";

ALTER TABLE "JobApplication" ADD CONSTRAINT "JobApplication_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobApplication" DROP CONSTRAINT IF EXISTS "JobApplication_postingId_fkey";

ALTER TABLE "JobApplication" ADD CONSTRAINT "JobApplication_postingId_fkey" FOREIGN KEY ("postingId") REFERENCES "JobPosting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Budget" DROP CONSTRAINT IF EXISTS "Budget_propertyId_fkey";

ALTER TABLE "Budget" ADD CONSTRAINT "Budget_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" DROP CONSTRAINT IF EXISTS "Invoice_propertyId_fkey";

ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceLineItem" DROP CONSTRAINT IF EXISTS "InvoiceLineItem_propertyId_fkey";

ALTER TABLE "InvoiceLineItem" ADD CONSTRAINT "InvoiceLineItem_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceLineItem" DROP CONSTRAINT IF EXISTS "InvoiceLineItem_invoiceId_fkey";

ALTER TABLE "InvoiceLineItem" ADD CONSTRAINT "InvoiceLineItem_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaxReturn" DROP CONSTRAINT IF EXISTS "TaxReturn_propertyId_fkey";

ALTER TABLE "TaxReturn" ADD CONSTRAINT "TaxReturn_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaxDeduction" DROP CONSTRAINT IF EXISTS "TaxDeduction_propertyId_fkey";

ALTER TABLE "TaxDeduction" ADD CONSTRAINT "TaxDeduction_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostCenter" DROP CONSTRAINT IF EXISTS "CostCenter_propertyId_fkey";

ALTER TABLE "CostCenter" ADD CONSTRAINT "CostCenter_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostAllocation" DROP CONSTRAINT IF EXISTS "CostAllocation_propertyId_fkey";

ALTER TABLE "CostAllocation" ADD CONSTRAINT "CostAllocation_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostAllocation" DROP CONSTRAINT IF EXISTS "CostAllocation_costCenterId_fkey";

ALTER TABLE "CostAllocation" ADD CONSTRAINT "CostAllocation_costCenterId_fkey" FOREIGN KEY ("costCenterId") REFERENCES "CostCenter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostAllocation" DROP CONSTRAINT IF EXISTS "CostAllocation_accountId_fkey";

ALTER TABLE "CostAllocation" ADD CONSTRAINT "CostAllocation_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "LedgerAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeDocument" DROP CONSTRAINT IF EXISTS "EmployeeDocument_propertyId_fkey";

ALTER TABLE "EmployeeDocument" ADD CONSTRAINT "EmployeeDocument_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeDocument" DROP CONSTRAINT IF EXISTS "EmployeeDocument_employeeId_fkey";

ALTER TABLE "EmployeeDocument" ADD CONSTRAINT "EmployeeDocument_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Grievance" DROP CONSTRAINT IF EXISTS "Grievance_propertyId_fkey";

ALTER TABLE "Grievance" ADD CONSTRAINT "Grievance_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisciplinaryAction" DROP CONSTRAINT IF EXISTS "DisciplinaryAction_propertyId_fkey";

ALTER TABLE "DisciplinaryAction" ADD CONSTRAINT "DisciplinaryAction_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisciplinaryAction" DROP CONSTRAINT IF EXISTS "DisciplinaryAction_grievanceId_fkey";

ALTER TABLE "DisciplinaryAction" ADD CONSTRAINT "DisciplinaryAction_grievanceId_fkey" FOREIGN KEY ("grievanceId") REFERENCES "Grievance"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisciplinaryAction" DROP CONSTRAINT IF EXISTS "DisciplinaryAction_employeeId_fkey";

ALTER TABLE "DisciplinaryAction" ADD CONSTRAINT "DisciplinaryAction_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OvertimeEntry" DROP CONSTRAINT IF EXISTS "OvertimeEntry_propertyId_fkey";

ALTER TABLE "OvertimeEntry" ADD CONSTRAINT "OvertimeEntry_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryStructure" DROP CONSTRAINT IF EXISTS "SalaryStructure_propertyId_fkey";

ALTER TABLE "SalaryStructure" ADD CONSTRAINT "SalaryStructure_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BenefitPlan" DROP CONSTRAINT IF EXISTS "BenefitPlan_propertyId_fkey";

ALTER TABLE "BenefitPlan" ADD CONSTRAINT "BenefitPlan_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeductionType" DROP CONSTRAINT IF EXISTS "DeductionType_propertyId_fkey";

ALTER TABLE "DeductionType" ADD CONSTRAINT "DeductionType_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeBenefit" DROP CONSTRAINT IF EXISTS "EmployeeBenefit_propertyId_fkey";

ALTER TABLE "EmployeeBenefit" ADD CONSTRAINT "EmployeeBenefit_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeBenefit" DROP CONSTRAINT IF EXISTS "EmployeeBenefit_employeeId_fkey";

ALTER TABLE "EmployeeBenefit" ADD CONSTRAINT "EmployeeBenefit_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeDeduction" DROP CONSTRAINT IF EXISTS "EmployeeDeduction_propertyId_fkey";

ALTER TABLE "EmployeeDeduction" ADD CONSTRAINT "EmployeeDeduction_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeDeduction" DROP CONSTRAINT IF EXISTS "EmployeeDeduction_employeeId_fkey";

ALTER TABLE "EmployeeDeduction" ADD CONSTRAINT "EmployeeDeduction_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FixedAsset" DROP CONSTRAINT IF EXISTS "FixedAsset_propertyId_fkey";

ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetConditionLog" DROP CONSTRAINT IF EXISTS "AssetConditionLog_assetId_fkey";

ALTER TABLE "AssetConditionLog" ADD CONSTRAINT "AssetConditionLog_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "FixedAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetConditionLog" DROP CONSTRAINT IF EXISTS "AssetConditionLog_propertyId_fkey";

ALTER TABLE "AssetConditionLog" ADD CONSTRAINT "AssetConditionLog_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetDisposal" DROP CONSTRAINT IF EXISTS "AssetDisposal_propertyId_fkey";

ALTER TABLE "AssetDisposal" ADD CONSTRAINT "AssetDisposal_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankAccount" DROP CONSTRAINT IF EXISTS "BankAccount_propertyId_fkey";

ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankTransaction" DROP CONSTRAINT IF EXISTS "BankTransaction_propertyId_fkey";

ALTER TABLE "BankTransaction" ADD CONSTRAINT "BankTransaction_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankTransaction" DROP CONSTRAINT IF EXISTS "BankTransaction_bankAccountId_fkey";

ALTER TABLE "BankTransaction" ADD CONSTRAINT "BankTransaction_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankTransfer" DROP CONSTRAINT IF EXISTS "BankTransfer_propertyId_fkey";

ALTER TABLE "BankTransfer" ADD CONSTRAINT "BankTransfer_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfitCenter" DROP CONSTRAINT IF EXISTS "ProfitCenter_propertyId_fkey";

ALTER TABLE "ProfitCenter" ADD CONSTRAINT "ProfitCenter_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SystemSetting" DROP CONSTRAINT IF EXISTS "SystemSetting_propertyId_fkey";

ALTER TABLE "SystemSetting" ADD CONSTRAINT "SystemSetting_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" DROP CONSTRAINT IF EXISTS "Campaign_propertyId_fkey";

ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyTransaction" DROP CONSTRAINT IF EXISTS "LoyaltyTransaction_propertyId_fkey";

ALTER TABLE "LoyaltyTransaction" ADD CONSTRAINT "LoyaltyTransaction_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyTransaction" DROP CONSTRAINT IF EXISTS "LoyaltyTransaction_guestId_fkey";

ALTER TABLE "LoyaltyTransaction" ADD CONSTRAINT "LoyaltyTransaction_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompetitorRate" DROP CONSTRAINT IF EXISTS "CompetitorRate_propertyId_fkey";

ALTER TABLE "CompetitorRate" ADD CONSTRAINT "CompetitorRate_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShiftAssignment" DROP CONSTRAINT IF EXISTS "ShiftAssignment_propertyId_fkey";

ALTER TABLE "ShiftAssignment" ADD CONSTRAINT "ShiftAssignment_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShiftAssignment" DROP CONSTRAINT IF EXISTS "ShiftAssignment_employeeId_fkey";

ALTER TABLE "ShiftAssignment" ADD CONSTRAINT "ShiftAssignment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Department" DROP CONSTRAINT IF EXISTS "Department_propertyId_fkey";

ALTER TABLE "Department" ADD CONSTRAINT "Department_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceivedNote" DROP CONSTRAINT IF EXISTS "GoodsReceivedNote_propertyId_fkey";

ALTER TABLE "GoodsReceivedNote" ADD CONSTRAINT "GoodsReceivedNote_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceivedNote" DROP CONSTRAINT IF EXISTS "GoodsReceivedNote_purchaseOrderId_fkey";

ALTER TABLE "GoodsReceivedNote" ADD CONSTRAINT "GoodsReceivedNote_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceivedNoteLine" DROP CONSTRAINT IF EXISTS "GoodsReceivedNoteLine_propertyId_fkey";

ALTER TABLE "GoodsReceivedNoteLine" ADD CONSTRAINT "GoodsReceivedNoteLine_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceivedNoteLine" DROP CONSTRAINT IF EXISTS "GoodsReceivedNoteLine_grnId_fkey";

ALTER TABLE "GoodsReceivedNoteLine" ADD CONSTRAINT "GoodsReceivedNoteLine_grnId_fkey" FOREIGN KEY ("grnId") REFERENCES "GoodsReceivedNote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceivedNoteLine" DROP CONSTRAINT IF EXISTS "GoodsReceivedNoteLine_inventoryItemId_fkey";

ALTER TABLE "GoodsReceivedNoteLine" ADD CONSTRAINT "GoodsReceivedNoteLine_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DepreciationEntry" DROP CONSTRAINT IF EXISTS "DepreciationEntry_propertyId_fkey";

ALTER TABLE "DepreciationEntry" ADD CONSTRAINT "DepreciationEntry_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DepreciationEntry" DROP CONSTRAINT IF EXISTS "DepreciationEntry_assetId_fkey";

ALTER TABLE "DepreciationEntry" ADD CONSTRAINT "DepreciationEntry_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "FixedAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffAnnouncement" DROP CONSTRAINT IF EXISTS "StaffAnnouncement_propertyId_fkey";

ALTER TABLE "StaffAnnouncement" ADD CONSTRAINT "StaffAnnouncement_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffDocument" DROP CONSTRAINT IF EXISTS "StaffDocument_propertyId_fkey";

ALTER TABLE "StaffDocument" ADD CONSTRAINT "StaffDocument_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffShift" DROP CONSTRAINT IF EXISTS "StaffShift_propertyId_fkey";

ALTER TABLE "StaffShift" ADD CONSTRAINT "StaffShift_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffPerformance" DROP CONSTRAINT IF EXISTS "StaffPerformance_propertyId_fkey";

ALTER TABLE "StaffPerformance" ADD CONSTRAINT "StaffPerformance_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeatureFlag" DROP CONSTRAINT IF EXISTS "FeatureFlag_propertyId_fkey";

ALTER TABLE "FeatureFlag" ADD CONSTRAINT "FeatureFlag_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookDelivery" DROP CONSTRAINT IF EXISTS "WebhookDelivery_subscriptionId_fkey";

ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "WebhookSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManagedSecretVersion" DROP CONSTRAINT IF EXISTS "ManagedSecretVersion_secretId_fkey";

ALTER TABLE "ManagedSecretVersion" ADD CONSTRAINT "ManagedSecretVersion_secretId_fkey" FOREIGN KEY ("secretId") REFERENCES "ManagedSecret"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SecretAccessLog" DROP CONSTRAINT IF EXISTS "SecretAccessLog_secretId_fkey";

ALTER TABLE "SecretAccessLog" ADD CONSTRAINT "SecretAccessLog_secretId_fkey" FOREIGN KEY ("secretId") REFERENCES "ManagedSecret"("id") ON DELETE CASCADE ON UPDATE CASCADE;
