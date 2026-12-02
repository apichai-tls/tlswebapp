# วิธีเช็คและเปิด `smb_message_echoes` บน Meta Developer Dashboard

> **สถานะ:** บันทึกไว้สำหรับทำในอนาคต (ยังไม่ดำเนินการตอนนี้)  
> **เป้าหมาย:** ให้ข้อความที่พนักงานตอบลูกค้าจาก **WhatsApp Business App / WhatsApp Web** (เช่น หลังเลิกงานตอนที่ Cloud Run หรี่ CPU ด้วย `--cpu-throttling`) ถูกยิงผ่าน **Meta Cloud API Webhook** เข้ามาบันทึกใน **Omnichannel Live Chat** ทันที 24 ชม. โดยไม่ต้องจ่ายค่า Cloud Run `--no-cpu-throttling` เพิ่ม

---

## ข้อกำหนดเบื้องต้น (Prerequisites)
- เบอร์ WhatsApp ของร้าน (`+66 94 691 6668`, Phone Number ID `2388321071224396`, WABA ID `425291338024231`) ต้องเชื่อมต่อในโหมด **WhatsApp Business App Coexistence** (ใช้แอปมือถือ/WA Web ควบคู่กับ Cloud API)
- โค้ดฝั่งรับ Webhook ในระบบพร้อมใช้งานอยู่แล้วที่ `src/app/api/webhooks/social/route.ts` (handler `val.message_echoes` → `recordOutboundSocialMessageFromSystemInternal` พร้อมระบบ cross-source deduplication ไม่ให้ข้อความซ้ำกับ QR Bridge)

---

## ขั้นตอนการเช็คและเปิดใน Meta Developer Dashboard
1. เข้าไปที่ [Meta for Developers](https://developers.facebook.com/apps/) แล้วเลือก **App** ที่เชื่อมต่อกับ WhatsApp Business ของ That Laundry Shop
2. เมนูซ้ายมือไปที่ **WhatsApp → Configuration** (หรือ **Webhooks** → เลือก Object เป็น `Whatsapp Business Account`)
3. ตรวจสอบ **Callback URL** ให้ชี้ไปที่ Production:
   - `https://app.thatlaundryshop.com/api/webhooks/social`
4. เลื่อนลงมาที่หัวข้อ **Webhook fields** แล้วคลิก **Manage**
5. ค้นหา field ชื่อ **`smb_message_echoes`** (และตรวจสอบ `messages` ว่าเปิดอยู่แล้ว):
   - กดเปิด (**Subscribe**) ที่ **`smb_message_echoes`**
   - *(ตัวเลือกเสริม)* หากมี field **`smb_app_state_sync`** หรือ **`history`** สามารถตรวจสอบประกอบได้ตามสิทธิ์ของ App
6. กด **Done / Save**

---

## วิธีทดสอบหลังเปิดเสร็จ
1. ให้พนักงานลองส่งข้อความตอบลูกค้า (หรือเบอร์ทดสอบของร้านเอง) ผ่าน **WhatsApp Web** หรือ **WhatsApp Business App บนมือถือ**
2. ตรวจสอบในหน้า **Omnichannel Live Chat** ว่าข้อความที่ตอบไปเด้งเข้ามาทันทีหรือไม่
3. ตรวจสอบใน Production DB (`SocialMessage`) ว่ามีแถวใหม่ที่:
   - `id` ขึ้นต้นด้วย `msg_wa_echo_wamid.`
   - `deliveryMethod = 'whatsapp_cloud_api'`
   - `direction = 'outbound'`
   - หากมีแถวเหล่านี้เกิดขึ้น แปลว่า **`smb_message_echoes` ทำงานสมบูรณ์ 100%** (ซิงค์ได้แม้หลังเลิกงานตอนที่ QR Bridge หลับอยู่)
