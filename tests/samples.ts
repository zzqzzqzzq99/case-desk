import { Document, Packer, Paragraph, PageBreak, TextRun, Table, TableRow, TableCell } from 'docx'
import * as Excel from '@e965/xlsx'
import { PDFDocument } from 'pdf-lib'
import { createCanvas } from '@napi-rs/canvas'
import sharp from 'sharp'
export async function samples() {
  const pdf = await PDFDocument.create()
  const canvas = createCanvas(600, 800),
    ctx = canvas.getContext('2d')
  for (const i of [1, 2]) {
    ctx.fillStyle = i === 1 ? '#eeffee' : '#ffeedd'
    ctx.fillRect(0, 0, 600, 800)
    ctx.strokeStyle = '#183849'
    ctx.strokeRect(5, 5, 590, 790)
    ctx.fillStyle = ctx.strokeStyle
    ctx.font = 'bold 52px Arial'
    ctx.fillText('PAGE ' + i, 200, 400)
    const img = await pdf.embedPng(canvas.toBuffer('image/png'))
    pdf.addPage([600, 800]).drawImage(img, { x: 0, y: 0, width: 600, height: 800 })
  }
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            children: [new TextRun({ text: '民事案件 • 证据说明（模拟）', bold: true, size: 38 })],
          }),
          new Paragraph('第一页　中文段落与金额核对。'),
          new Table({
            rows: ['证据名称', '提交回执 01'].map(
              (text) => new TableRow({ children: [new TableCell({ children: [new Paragraph(text)] })] }),
            ),
          }),
          new Paragraph({ children: [new PageBreak(), new TextRun('第二页　末行合计 28,600 元。')] }),
        ],
      },
    ],
  })
  const book = Excel.utils.book_new()
  for (const tab of ['收款明细', '汇总核对']) {
    const rows = [
      Array.from({ length: 32 }, (_, i) => '第' + (i + 1) + '列'),
      [tab, ...Array(30).fill(''), 28600],
      ['合计', ...Array(30).fill(''), 28600],
    ]
    Excel.utils.book_append_sheet(book, Excel.utils.aoa_to_sheet(rows), tab)
  }
  const photo = await sharp(canvas.toBuffer('image/png'))
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer()
  return [
    Buffer.from(await pdf.save()),
    photo,
    await Packer.toBuffer(doc),
    Excel.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer,
  ]
}
export const names = ['扫描证据.pdf', '庭审照片.jpg', '中文说明.docx', '明细账.xlsx']
