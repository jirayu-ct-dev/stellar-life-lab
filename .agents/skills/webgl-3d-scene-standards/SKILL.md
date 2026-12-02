---
name: webgl-3d-scene-standards
description: Build, edit, or review 3D scenes in this Vue 3 + TresJS (Three.js) app — stars, nebulae, particles, shaders, bloom/post-processing, camera and time controls. Use for any change under `src/scenes/` or to GLSL shaders, materials, particle systems, or render loops; not for plain DOM controls or 2D SVG charts (use web-ui-coding-standards for those).
---

# WebGL 3D Scene Standards

ฉาก 3D ต้องสวย ลื่น และซื่อตรงต่อฟิสิกส์: ภาพทุกอย่างอ่านค่าจากแบบจำลองใน `src/models/`
แล้วจึงวาด ฉากไม่คำนวณฟิสิกส์เอง

## ลำดับการตัดสินใจ

1. Requirement ใน `doc/stellar-life-requirements.md`
2. โครงสร้างและ pattern ที่มีอยู่ใน `src/scenes/` และ `src/models/`
3. แนวทางใน skill นี้
4. ตัวอย่างและ API ปัจจุบันของ TresJS / Three.js (ตรวจเวอร์ชันใน `package.json` ก่อนใช้ API)

## โครงสร้าง

- หนึ่งฉาก = หนึ่ง component ใน `src/scenes/` ที่ห่อ `<TresCanvas>`; ตัวควบคุม ตัวเลข และคำบรรยาย
  อยู่ใน DOM นอก canvas
- ค่าที่ฉากใช้ (สี อุณหภูมิ รัศมี ความสว่าง ช่วงชีวิต) มาจากฟังก์ชันใน `src/models/*.js`
  ที่ทดสอบด้วย `node --test` ได้ ห้าม hard-code ค่าฟิสิกส์ใน shader หรือ template
- เวลาในฉากเดินด้วย fixed step ผ่านแบบจำลอง (`advance()`); ความเร็วเล่นและอัตราเฟรมต้องไม่เปลี่ยนผล
- Shader เก็บเป็นไฟล์ `.glsl` หรือ string แยกจาก component และส่งค่าเข้าเป็น uniform

## ความถูกต้องของภาพ

- สีดาวแปลงจากอุณหภูมิผิวด้วยสีวัตถุดำ (blackbody → sRGB) ผ่านฟังก์ชันในแบบจำลอง ไม่เลือกสีเอง
- ขนาดและเวลาที่ต่างกันหลายลำดับขนาด ใช้สเกลลอการิทึม และแสดงค่าจริงใน DOM
- สิ่งที่ขยายเกินจริงหรือทำเพื่อความสวย (bloom, เปลวสุริยะ, ความเร็วหมุน) ต้องมีป้ายบอกในหน้าเว็บ
- ใช้ตารางวิวัฒนาการดาวที่เผยแพร่ (เช่น MIST หรือสูตรของ Hurley et al.) แทนการแต่งตัวเลข และอ้างแหล่งที่มา

## ประสิทธิภาพ

- เป้าหมาย 60 fps บนโน้ตบุ๊กทั่วไป และอย่างน้อย 30 fps บนมือถือระดับกลาง
- ใช้ `InstancedMesh` หรือ `Points` + `BufferGeometry` สำหรับอนุภาคจำนวนมาก ไม่สร้าง mesh ต่ออนุภาค
- จำกัด `devicePixelRatio` (เช่นไม่เกิน 2) และลดจำนวนอนุภาค/คุณภาพ bloom บนจอเล็กหรือเครื่องช้า
- ไม่สร้าง geometry, material หรือ texture ใหม่ในทุกเฟรม; อัปเดต uniform หรือ attribute แทน
- Dispose geometry, material, texture และ render target เมื่อฉากถูกถอดหรือเปลี่ยน
- หยุด render loop เมื่อแท็บถูกซ่อน, ฉากไม่อยู่ในจอ หรือ component ถูก deactivate

## Accessibility และความปลอดภัยของภาพ

- canvas ต้องมี `role="img"` และ `aria-label` ที่บอกสถานะปัจจุบันของดาว
- `prefers-reduced-motion: reduce`: ปิดกล้องหมุนเอง ผิวเดือด และแสงวาบ แสดงภาพนิ่งของแต่ละช่วงแทน
- แสงวาบ (เช่นซูเปอร์โนวา) ห้ามกะพริบเกิน 3 ครั้งต่อวินาที และค่อย ๆ สว่างขึ้นแทนการกระโดดจากมืดเป็นสว่างเต็มจอ
- ไม่มี WebGL: แสดงภาพนิ่งสำรองพร้อมข้อความ และตัวควบคุม/ตัวเลขยังใช้งานได้
- กล้องควบคุมด้วยคีย์บอร์ดได้ หรือมีปุ่มมุมกล้องสำเร็จรูปใน DOM

## Verification

- `npm test`, `npm run typecheck`, `npm run build`
- เปิด `npm run dev` และตรวจในเบราว์เซอร์จริงทั้ง desktop และ mobile viewport:
  ไม่มี error/warning ของ WebGL ใน console, fps อยู่ในเป้า (วัดด้วย performance panel หรือ stats),
  เปลี่ยนฉากไปมาหลายรอบแล้วหน่วยความจำ GPU ไม่โตขึ้นเรื่อย ๆ
- ตรวจ reduced motion และกรณีไม่มี WebGL
- รายงาน fps ที่วัดได้, เครื่อง/เบราว์เซอร์ที่ใช้ตรวจ และสิ่งที่ยังไม่ได้ตรวจ
