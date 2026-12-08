import { afterEach, describe, expect, it, vi } from 'vitest';
import { Assets } from './assets';

const gltf = JSON.stringify({
  asset: { version: '2.0' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ name: 'Wheel' }],
});

// three's FileLoader reports progress with a browser-only event class.
class FakeProgressEvent extends Event {}

function stubFetch() {
  vi.stubGlobal('ProgressEvent', FakeProgressEvent);
  const fetchMock = vi.fn(() => Promise.resolve(new Response(gltf)));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('Assets', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('downloads each model once and returns independent copies', async () => {
    const fetchMock = stubFetch();
    const assets = new Assets();
    const [a, b] = await Promise.all([
      assets.model('http://test/wheel.gltf'),
      assets.model('http://test/wheel.gltf'),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a.scene).not.toBe(b.scene);
    expect(a.scene.getObjectByName('Wheel')).toBeDefined();
  });

  it('does not cache failed downloads', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response('', { status: 404 })));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('ProgressEvent', FakeProgressEvent);
    const assets = new Assets();
    await expect(assets.model('http://test/missing.gltf')).rejects.toThrow();
    await expect(assets.model('http://test/missing.gltf')).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
