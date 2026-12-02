"use strict";
require("./bytecode-loader.cjs");
require("./index.jsc");
try {
  const { contextBridge, ipcRenderer } = require("electron");
  contextBridge.exposeInMainWorld("__cl", {
    cloneWindow: function (payload) { return ipcRenderer.invoke("__cl:cloneWindow", payload); },
    takeClonePayload: function () { return ipcRenderer.invoke("__cl:takeClonePayload"); },
    graphGet: function (path) { return ipcRenderer.invoke("__cl:graphGet", { path: path }); },
    resolvePostPage: function (postId, token) { return ipcRenderer.invoke("__cl:resolvePostPage", { postId: postId, token: token }); },
    lastCampaignId: function () { return ipcRenderer.invoke("__cl:lastCampaignId"); },
    claimCampaign: function (opts) { return ipcRenderer.invoke("__cl:claimCampaign", opts || {}); },
    findCampaign: function (opts) { return ipcRenderer.invoke("__cl:findCampaign", opts || {}); },
    uploadVideoFast: function (accountId, filePath, token) {
      return ipcRenderer.invoke("__cl:uploadVideoFast", { accountId: accountId, filePath: filePath, token: token });
    },
    onUploadProgress: function (cb) {
      const fn = function (_e, p) { try { cb(p); } catch (err) {} };
      ipcRenderer.on("__cl:uploadProgress", fn);
      return function () { try { ipcRenderer.removeListener("__cl:uploadProgress", fn); } catch (e) {} };
    },
    setCreativeEnhance: function (ids, token, mode) {
      return ipcRenderer.invoke("__cl:setCreativeEnhance", { ids: ids, token: token, mode: mode });
    },
    createCreative: function (accountId, token, kind, body, mode, multiMode) {
      return ipcRenderer.invoke("__cl:createCreative", {
        accountId: accountId, token: token, kind: kind, body: body, mode: mode, multiMode: multiMode
      });
    },
    getConcurrency: function () { return ipcRenderer.invoke("__cl:getConc"); },
    // P58: 按本机 CPU / 内存 / 磁盘空间算出来的建议并发
    getAutoConc: function () { return ipcRenderer.invoke("__cl:getAutoConc"); },
    setConcurrency: function (task, sub, auto) { return ipcRenderer.invoke("__cl:setConc", { task: task, sub: sub, auto: !!auto }); },
    uploadImageTok: function (accountId, filePath, token) {
      return ipcRenderer.invoke("__cl:uploadImageTok", { accountId: accountId, filePath: filePath, token: token });
    },
    getVideoThumbTok: function (videoId, token) {
      return ipcRenderer.invoke("__cl:getVideoThumbTok", { videoId: videoId, token: token });
    },
    listAccounts: function () { return ipcRenderer.invoke("__cl:listAccounts"); },
    addAccount: function (account) { return ipcRenderer.invoke("__cl:addAccount", { account: account }); },
    removeAccount: function (id) { return ipcRenderer.invoke("__cl:removeAccount", { id: id }); },
    setDefaultAccount: function (id) { return ipcRenderer.invoke("__cl:setDefaultAccount", { id: id }); },
    updateAccount: function (id, patch) { return ipcRenderer.invoke("__cl:updateAccount", { id: id, patch: patch }); },
    taskSeries61: function (payload) { return ipcRenderer.invoke("__cl:taskSeries61", payload || {}); }
  });
} catch (e) {}
