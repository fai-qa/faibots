import { expect, it } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import { fromPastedTable } from './content'
import { createWorkbook } from './excel'

const sheet = (source: string) => {
  const file = createWorkbook(fromPastedTable(source))
  return strFromU8(unzipSync(file)['xl/worksheets/sheet2.xml']!)
}

it('preserves literal cells and repeated rows when making a file from a spreadsheet', () => {
  const data = 'المدينة, المنطقة\tID\tUnits\tNote\r\nالدوحة\t001\t196\t=1+1\r\nالدوحة\t001\t196\t=1+1'
  const xml = sheet(data)
  expect(xml).toContain('المدينة, المنطقة')
  expect(xml.match(/>الدوحة</g)).toHaveLength(2)
  expect(xml).toContain('>001<')
  expect(xml).toContain('<v>196</v>')
  expect(xml).toContain('>=1+1<')
  expect(xml).not.toMatch(/<f[ >]/)
  expect(xml).toContain('ref="A1:D3"')
})

it('uses CSV quoting rules without interpreting pipes, URLs or Markdown', () => {
  const xml = sheet('\ufeff"Column\t1",Comment,Amount\n"1,2","**a|b**\nhttps://example.invalid",1234567890123456')
  expect(xml).toContain('>1,2<')
  expect(xml).toContain('**a|b**')
  expect(xml).toContain('>1234567890123456<')
  expect(xml).not.toMatch(/<hyperlink|TargetMode=/)
})

it('keeps every input row, including more than the chart limit, or explains the file limit', () => {
  expect(sheet('ID,Name\n' + '001,Item\n'.repeat(45))).toContain('ref="A1:B46"')
  expect(() => sheet('Name,Units\nTest')).toThrow(/Line 2/)
  expect(() => sheet('A,B\n' + 'x,1\n'.repeat(4000))).toThrow(/4,000/)
  expect(() => sheet('A,B,C,D,E\n' + 'x,1,2,3,4\n'.repeat(3200))).toThrow(/16,000/)
  expect(() => sheet('A,B\nx,' + 'y'.repeat(32768))).toThrow(/32,767/)
  expect(() => sheet('A,B\nx,y\u0000')).toThrow(/control/)
})

// Build synthetic boundary lines the same way as the chat-share fixtures.
const beginKey = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')
const endKey = ['-----END', 'PRIVATE KEY-----'].join(' ')
it.each([
  'User,PassWord\nPerson,private',
  'Name\tAPI key\nPerson\tprivate',
  'Field,Value\naccess_token,private',
  'Field,Value\nPerson,"password =\nprivate|field"',
  'Field,Value\nSystem password =,private',
  'Account,كلمة المرور\nPerson,private',
  'Account,الرمز السري\nPerson,private',
  'Account,رمز الدخول\nPerson,private',
  'Account,توكن\nPerson,private',
  'Account,مفتاح الواجهة\nPerson,private',
  `Field,Value\nNotes,"${beginKey}"\nData,private\nMore,"${endKey}"`,
  'Field,Value\nPerson,Bearer fake-example-key'
])('stops a recognized credential before converting a table (case %#)', source => {
  expect(() => fromPastedTable(source)).toThrow(/password or key/)
})
