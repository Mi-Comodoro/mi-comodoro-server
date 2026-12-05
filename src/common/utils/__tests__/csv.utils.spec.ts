import { buildCsv, buildCsvRow, CSV_BOM, escapeCsvCell } from '../csv.utils';

describe('csv.utils', () => {
  describe('escapeCsvCell', () => {
    it('deja intacto el texto simple y convierte nulos en vacío', () => {
      expect(escapeCsvCell('hola')).toBe('hola');
      expect(escapeCsvCell(null)).toBe('');
      expect(escapeCsvCell(undefined)).toBe('');
    });

    it('entrecomilla comas y duplica las comillas', () => {
      expect(escapeCsvCell('Pérez, Ana')).toBe('"Pérez, Ana"');
      expect(escapeCsvCell('dijo "hola"')).toBe('"dijo ""hola"""');
    });

    it('entrecomilla los saltos de línea', () => {
      expect(escapeCsvCell('a\nb')).toBe('"a\nb"');
      expect(escapeCsvCell('a\r\nb')).toBe('"a\r\nb"');
    });

    it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\tdato', '\rdato'])(
      'neutraliza el inicio de fórmula %j con apóstrofo',
      (value) => {
        const result = escapeCsvCell(value);
        expect(result.replace(/^"/, '').startsWith("'")).toBe(true);
      },
    );

    it('neutraliza una fórmula que además lleva comas o comillas', () => {
      expect(escapeCsvCell('=HYPERLINK("http://x.co","a")')).toBe(
        `"'=HYPERLINK(""http://x.co"",""a"")"`,
      );
    });

    it('no prefija números, booleanos ni valores que no empiezan con símbolo', () => {
      expect(escapeCsvCell(-5)).toBe('-5');
      expect(escapeCsvCell(12.5)).toBe('12.5');
      expect(escapeCsvCell(true)).toBe('true');
      expect(escapeCsvCell('a=b')).toBe('a=b');
    });

    it('serializa las fechas en ISO y deja vacía una fecha inválida', () => {
      expect(escapeCsvCell(new Date('2026-01-02T03:04:05.000Z'))).toBe('2026-01-02T03:04:05.000Z');
      expect(escapeCsvCell(new Date('x'))).toBe('');
    });
  });

  describe('buildCsvRow', () => {
    it('une con coma y termina en CRLF', () => {
      expect(buildCsvRow(['a', 'b,c', 3])).toBe('a,"b,c",3\r\n');
    });
  });

  describe('buildCsv', () => {
    it('empieza con BOM y cabeceras', () => {
      const csv = buildCsv(['Id', 'Correo'], [['1', 'a@b.co']]);
      expect(csv.startsWith(CSV_BOM + 'Id,Correo\r\n')).toBe(true);
      expect(csv).toBe(CSV_BOM + 'Id,Correo\r\n1,a@b.co\r\n');
    });

    it('con cero filas devuelve solo BOM y cabeceras', () => {
      expect(buildCsv(['Id', 'Correo'], [])).toBe(CSV_BOM + 'Id,Correo\r\n');
    });
  });
});
