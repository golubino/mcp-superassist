import Ajv, { type ValidateFunction } from 'ajv';

const ajv = new Ajv({ allErrors: true, strict: false, coerceTypes: false });
const validatorCache = new Map<string, ValidateFunction>();

const parseSchema = (schema: unknown): Record<string, unknown> | null => {
  if (!schema) return null;
  if (typeof schema === 'object') return schema as Record<string, unknown>;
  if (typeof schema !== 'string' || schema.trim().length === 0) return null;

  try {
    const parsed = JSON.parse(schema);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

const validateFeenlaceScope = (toolName: string, args: Record<string, unknown>): void => {
  if (!/code_read$/i.test(toolName)) return;

  const scope = args.scope;
  if (typeof scope !== 'string') return;

  const metadataObjectPattern = /(?:^|,)\s*(?:Справочник|Документ|РегистрСведений|РегистрНакопления|РегистрБухгалтерии|Отчет|Обработка|ПланВидовХарактеристик|ПланСчетов|БизнесПроцесс|Задача|Catalog|Document|InformationRegister|AccumulationRegister|AccountingRegister|Report|DataProcessor)\s*[./]/giu;
  const objectCount = Array.from(scope.matchAll(metadataObjectPattern)).length;

  if (objectCount > 1) {
    throw new Error(
      'Параметр scope содержит несколько объектов метаданных 1С. feenlance.code_read принимает один объект за вызов. Разделите список на отдельные MCP-вызовы с разными call_id.',
    );
  }
};

export const validateToolCall = (
  toolName: string,
  args: Record<string, unknown>,
  rawSchema?: unknown,
): void => {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new Error('Invalid arguments: MCP tool arguments must be an object');
  }

  validateFeenlaceScope(toolName, args);

  const schema = parseSchema(rawSchema);
  if (!schema || Object.keys(schema).length === 0) return;

  try {
    const cacheKey = `${toolName}:${JSON.stringify(schema)}`;
    let validate = validatorCache.get(cacheKey);
    if (!validate) {
      validate = ajv.compile(schema);
      validatorCache.set(cacheKey, validate);
    }

    if (!validate(args)) {
      const details = (validate.errors || [])
        .map(error => `${error.instancePath || '/'} ${error.message || 'is invalid'}`)
        .join('; ');
      throw new Error(`Invalid arguments for ${toolName}: ${details}`);
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Invalid arguments for')) {
      throw error;
    }
    // A malformed schema supplied by a server must not prevent calling the
    // server. The server remains the final authority for its own schema.
  }
};
