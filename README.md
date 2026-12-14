# KhaKlong

ระบบรับออเดอร์ด้วย QR สำหรับร้านอาหาร ลูกค้าสแกน QR ประจำโต๊ะเพื่อสั่งอาหาร และร้านจัดการออเดอร์ เมนู โต๊ะ และยอดขายจากมือถือได้

## โครงสร้าง

- `index.html`, `app.js`, `styles.css` — เว็บแอป
- `config.js` — ค่าเชื่อมต่อ Supabase ฝั่งเว็บ (publishable key เท่านั้น)
- `supabase/migrations` — โครงสร้างฐานข้อมูล, RLS และ Functions
- `.github/workflows/deploy-pages.yml` — เผยแพร่เว็บไป GitHub Pages

เว็บไซต์: <https://khaklong.com>

> ห้ามใส่ Supabase secret key หรือ service-role key ลงใน repository
