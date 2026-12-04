export const pictureSrc = (digest: string) => `/img/${digest}`;

export const previewSrc = (digest: string) => `/img/${digest}/preview`;

export function loadPicture(src: string) {
  const image = new Image();
  image.src = src;
  return {
    ready: image.decode().then(
      () => true,
      () => false,
    ),
    release() {
      image.src = "";
    },
  };
}
