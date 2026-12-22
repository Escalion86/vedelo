import { queryValueAtom } from '../queryCollectionBridge'

const loggedUserAtom = queryValueAtom(['loggedUser'], null)

export default loggedUserAtom
