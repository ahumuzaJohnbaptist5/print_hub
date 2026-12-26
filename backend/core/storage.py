"""Cloudinary storage that sends office and text files as 'raw' instead of 'image'."""
from cloudinary_storage.storage import MediaCloudinaryStorage

RAW_EXTENSIONS = ('.doc', '.docx', '.pptx', '.txt')


class DocumentCloudinaryStorage(MediaCloudinaryStorage):
    # PDFs and pictures stay as 'image', so links to files already uploaded keep working.
    def _get_resource_type(self, name):
        return 'raw' if name.lower().endswith(RAW_EXTENSIONS) else 'image'
