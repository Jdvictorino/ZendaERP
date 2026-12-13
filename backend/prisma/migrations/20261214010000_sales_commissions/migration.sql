ALTER TABLE "users" ADD COLUMN "commissionRate" DECIMAL(5, 2) NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD CONSTRAINT "users_commissionRate_check" CHECK ("commissionRate" BETWEEN 0 AND 100);

CREATE TABLE "sales_commissions" (
    "invoiceId" TEXT NOT NULL PRIMARY KEY,
    "sellerId" TEXT NOT NULL,
    "sellerName" TEXT NOT NULL,
    "rate" DECIMAL(5, 2) NOT NULL CHECK ("rate" > 0 AND "rate" <= 100),
    CONSTRAINT "sales_commissions_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

DROP TRIGGER "users_change_history" ON "users";
CREATE TRIGGER "users_change_history"
AFTER INSERT OR DELETE OR UPDATE OF "firstName", "lastName", "employeeId", "cargo", "role", "status", "isAdmin", "branchId", "warehouseId", "passwordHash", "pinHash", "email", "commissionRate" ON "users"
FOR EACH ROW EXECUTE FUNCTION capture_company_change('user', 'employeeId', 'firstName', 'lastName', 'employeeId', 'cargo', 'role', 'status', 'isAdmin', 'branchId', 'warehouseId', 'commissionRate');
