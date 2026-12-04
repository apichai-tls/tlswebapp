# Future Backlog: Corporate Free Delivery & INV Versioning Rules

> **Status:** Implemented locally on `feature/multi-brand-crm` (2026-12-04 — pending user review & DB column `isFreeDelivery` push before Prod deploy).  
> **Recorded:** 2026-12-04

---

## 1. Corporate CRM Setting: Auto-Check `Free Delivery` on Job Creation
- **Goal:** ในหน้าตั้งค่า CRM ของลูกค้า Corporate (`isCorporate`) ให้มีตัวเลือก **`Free Delivery`** (เช่น ฟรีค่าส่งอัตโนมัติ) และเมื่อพนักงานเปิดงานใหม่ให้ลูกค้ารายนั้น ระบบจะต้อง **ติ๊ก `Free Delivery` ให้โดยอัตโนมัติ** (รวมถึงงาน Auto-Recurring ที่สร้างอัตโนมัติ)
- **Feasibility:** ทำได้ง่ายและสะอาด ใช้โครงสร้างเดียวกับ `vatType` / `corporateCommissionType` ของ Corp
- **Implementation Plan:**
  1. **Schema (`prisma/schema.prisma`) & Store (`src/lib/store.ts`):**
     - เพิ่มคอลัมน์ `isFreeDelivery Boolean @default(false)` ในโมเดล `Customer` (และอัปเดต DTO/Mapper ใน `src/actions/db.ts` + `src/lib/store.ts`)
  2. **CRM UI (`src/components/admin-customer-dialog.tsx` / `src/components/admin-customer-profile-modal.tsx`):**
     - เพิ่ม Checkbox/Switch `Free Delivery (ฟรีค่าส่งอัตโนมัติเมื่อเปิดงาน)` ภายใต้โซน Corporate Settings (ทำงานร่วมกับ `isVIP` / `hasPackage` หรือกำหนดให้ Corp รายนั้นใช้ได้ทันที)
  3. **Auto-Apply on Create Job (`src/app/admin/page.tsx`) & Auto-Recurring (`src/actions/db.ts`):**
     - ตอนเลือกลูกค้าในหน้า Create Job ให้ตรวจ `foundCustomer?.isFreeDelivery` แล้วเรียก `setIsFreeDelivery(true)` อัตโนมัติ (ยังปล่อยให้พนักงานกดเอาออกเองรายบิลได้หากจำเป็น)
     - ใน Auto-Recurring job creator (`src/actions/db.ts`) ให้ใส่ `Free Delivery` ใน `remark` และคิดค่าส่งเป็น `0` เมื่อ `customer.isFreeDelivery === true`

---

## 2. Preserve First INV Issue Date Across Newer INV Revisions
- **Goal:** วันที่ (`Date`) ที่แสดงบนหัวใบแจ้งหนี้ (`INV` / Proforma Invoice `PR-...`) ของงานเดียวกัน หากมีการแก้รายการแล้วออก Version ใหม่ (`rev1`, `rev2`, ...) ให้**คงวันที่ของใบแรกที่ออก (`rev0`) ไว้เหมือนเดิม** ไม่เปลี่ยนเป็นวันที่กดแก้ใหม่
- **Feasibility:** ทำได้ง่ายและปลอดภัย แนะนำให้ใช้ฟิลด์บันทึกวันที่ออกใบแรกโดยเฉพาะ
- **Implementation Plan:**
  1. **Persist First Issue Date:**
     - บันทึก `proformaIssuedAt` (ISO string หรือ DateTime) ลงใน `adminNotesJson.proformaIssuedAt` (หรือเพิ่มคอลัมน์ `proformaIssuedAt DateTime?` บน `Job`) **เฉพาะครั้งแรกที่ออก `rev0`**
     - สำหรับงานย้อนหลังที่ออก `rev0` ไปแล้วแต่ยังไม่มี `proformaIssuedAt`: fallback ไปใช้วันที่ของ `ActivityLog` แรกที่มี `proforma-*-rev0` หรือ `job.createdAt`
  2. **Render Date in INV Components:**
     - ใน `src/components/a5-receipt-dialog.tsx`, `src/components/auto-receipt-worker.tsx`, `src/app/admin/page.tsx` และหน้า `/tools/receipt-preview`: เมื่อสร้าง/พรีวิวเอกสารประเภท **`INV` / Proforma** ให้ส่งและแสดงวันที่จาก `proformaIssuedAt` แทน `new Date()` (ส่วน **`REC` / Receipt** ยังคงใช้วันที่รับชำระเงินจริงตามเดิม)

---

## 3. Remove Previous INV Revisions (Keep Only Latest INV Version)
- **Question:** เป็นไปได้ไหมที่จะลบ INV Version ก่อนหน้าออกไปเลย ให้เหลือแค่ Version ล่าสุด?
- **Answer:** **เป็นไปได้ 100% และทำได้สะอาดมากครับ**
- **Implementation Plan:**
  1. **Keep Only Latest Proforma URL in `job.billImageUrl` (`src/actions/db.ts`):**
     - ปัจจุบันใน `updateJobActionInternal` (`deduplicateAndSortBillUrls`, ประมาณบรรทัด `3927-3945`) ระบบใช้ canonical key เป็น `pf:${id}-rev${N}.png` จึงเก็บไว้ทั้ง `rev0`, `rev1`, `rev2` พร้อมกันใน `billImageUrl`
     - แก้ไข key ของไฟล์ Proforma ให้ยุบเหลือ key เดียว (เช่น `pf:latest`) โดยเลือกเก็บเฉพาะไฟล์ที่มี **เลข `revN` สูงสุด** (และหาก `revN` เท่ากันให้เลือกตัวที่ `v=<timestamp>` ล่าสุด) — วิธีนี้จะยังคงเก็บ `receipt-*.png` (REC) และรูปบิลเขียนมือไว้ตามเดิม 100%
  2. **GCS Storage Trade-off (ต้องยืนยันกับผู้ใช้ก่อนลบไฟล์จริงใน Bucket):**
     - **Option A (แนะนำ — ลบออกจาก `job.billImageUrl` อย่างเดียว):** หน้าเว็บ, รายงาน PDF/A5 และปุ่ม `Send INV` ในแชทจะเห็นและส่งได้เฉพาะ Version ล่าสุดไฟล์เดียว แต่ลิงก์รูปเก่าที่เคยส่งเข้า LINE/WhatsApp ลูกค้าไปแล้วในอดีตจะไม่กลายเป็นลิงก์เสีย (`404`) และยังเหลือเป็น Archive ใน GCS
     - **Option B (ลบไฟล์เก่าออกจาก GCS Bucket จริงๆ ด้วย):** เพิ่มขั้นตอนสั่งลบไฟล์ `proforma-*-revM.png` เวอร์ชันก่อนหน้าใน GCS Bucket หลังอัปโหลด `revN` สำเร็จ ช่วยประหยัดพื้นที่ Storage แต่ลิงก์ที่เคยเปิดดูย้อนหลังจะหายถาวร
  3. **UI Verification:**
     - ตรวจสอบปุ่ม **`Send INV`** ใน `src/components/job-customer-chat-panel.tsx` และ `src/components/a5-receipt-dialog.tsx` เพื่อให้แสดงและใช้งานได้ลื่นไหลเมื่อเหลือ `proforma-*-revN.png` เพียงใบเดียว
