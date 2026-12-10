import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';

// jsdom 的 window.scrollBy 只会往控制台喊「Not implemented」。跟读居中（§12.27）
// 开练就会调它 —— 每个开练的用例都喊一声，真正的报错就埋在噪音里了。补一个空实现；
// 要看它被叫了几次的用例自己 vi.stubGlobal('scrollBy', spy)。
window.scrollBy = () => {};
