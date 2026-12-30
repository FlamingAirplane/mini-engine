// Mini Engine core errors. Plain ES module, no dependencies, browser and Node.

export class EngineError extends Error {
  /**
   * @param {string} code machine-readable code, e.g. INVALID_ARGUMENT
   * @param {string} message plain-language message
   * @param {*} [details] optional extra JSON data
   */
  constructor(code, message, details) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export class ValidationError extends EngineError {
  /**
   * @param {Array<{path: string, message: string}>} errors
   * @param {string} [prefix]
   */
  constructor(errors, prefix = 'Scene validation failed') {
    const list = Array.isArray(errors) ? errors : [{ path: '', message: String(errors) }];
    const shown = list
      .slice(0, 8)
      .map((e) => `  - ${e.path || '(scene)'}: ${e.message}`)
      .join('\n');
    const more = list.length > 8 ? `\n  ... and ${list.length - 8} more` : '';
    super('VALIDATION', `${prefix}:\n${shown}${more}`, { errors: list });
    this.name = 'ValidationError';
    this.errors = list;
  }
}
