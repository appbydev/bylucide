// Motion captures requestAnimationFrame when first imported; without it its clock never ticks in bun test.
globalThis.requestAnimationFrame = callback => setTimeout(() => callback(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame = id => clearTimeout(id);
