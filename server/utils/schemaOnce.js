/**
 * Corre un ajuste de esquema (CREATE TABLE / ALTER) una sola vez por instancia de base.
 * Cada runSql programa una reescritura del archivo en sql.js (escritorio), así que repetir
 * el DDL en cada petición cuesta disco aunque no cambie nada.
 * Si se restaura una copia, la instancia cambia y el ajuste vuelve a correr.
 */
const doneByKey = new Map();

function currentDb() {
  try {
    return require('../database').getDb();
  } catch {
    return null;
  }
}

function runSchemaOnce(key, fn) {
  const db = currentDb();
  const prev = doneByKey.get(key);
  if (db && prev && prev.db === db) return prev.result;
  const result = fn();
  if (db) doneByKey.set(key, { db, result });
  return result;
}

/** Envuelve una función de esquema para que corra una vez por instancia de base. */
function schemaOnce(key, fn) {
  return function schemaOnceWrapper() {
    return runSchemaOnce(key, fn);
  };
}

module.exports = { runSchemaOnce, schemaOnce };
