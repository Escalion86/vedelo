import {
  handleEntityDocumentDelete,
  handleEntityDocumentReplace,
  handleEntityDocumentUpload,
} from '@server/entityDocumentRouteHandlers'

export const runtime = 'nodejs'

export const POST = (req, { params }) =>
  handleEntityDocumentUpload(req, params, 'events')

export const PATCH = (req, { params }) =>
  handleEntityDocumentReplace(req, params, 'events')

export const DELETE = (req, { params }) =>
  handleEntityDocumentDelete(req, params, 'events')