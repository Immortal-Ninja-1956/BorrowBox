export function uploadError(status: number) {
  switch (status) {
    case 400: return "Choose a valid still JPG, PNG, WebP or GIF up to 20 megapixels.";
    case 401: return "Sign in again to upload a photo.";
    case 403: return "Your account cannot upload photos. Contact BorrowBox support.";
    case 413: return "Choose a photo up to 5 MiB.";
    case 429: return "Upload limit reached. Wait before trying again.";
    case 503: return "Photo uploads are temporarily unavailable. Try again later.";
    default: return "Couldn’t save the photo. Check your connection and try again.";
  }
}
