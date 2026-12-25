import { afterEach } from 'vitest';

// Симуляція рахує без пауз. Якщо файл мовчить довше хвилини, vitest вважає його
// завислим, тож після кожного тесту даємо йому відзвітувати.
afterEach(() => new Promise<void>((resolve) => void setImmediate(resolve)));
