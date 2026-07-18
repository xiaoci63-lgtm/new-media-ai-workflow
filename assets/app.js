// assets/app.js - 新媒体 AI 工作流前端原型交互逻辑（已关联后端 API）
(function () {
    'use strict';

    // ===== 0. API Client =====
    var API_BASE = 'http://127.0.0.1:8787/api';

    function apiClient(path, options) {
        options = options || {};
        options.headers = options.headers || {};
        if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
            options.headers['Content-Type'] = 'application/json';
            options.body = JSON.stringify(options.body);
        }
        return fetch(API_BASE + path, options).then(function (res) {
            if (!res.ok) {
                return res.json().then(function (err) { throw new Error(err.error || '请求失败'); });
            }
            return res.json();
        });
    }

    function formatNumber(n) {
        if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
        if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
        return String(n);
    }

    function escapeHtml(str) {
        if (!str) return '';
        return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function showToast(message, type) {
        type = type || 'success';
        var toast = document.createElement('div');
        toast.style.cssText = 'position:fixed;top:20px;right:20px;padding:0.75rem 1.25rem;border-radius:6px;font-size:0.85rem;font-weight:600;color:white;z-index:9999;box-shadow:0 4px 12px rgba(0,0,0,0.15);background:' + (type === 'error' ? '#ef4444' : type === 'warning' ? '#f59e0b' : '#22c55e') + ';';
        toast.textContent = message;
        document.body.appendChild(toast);
        setTimeout(function () { toast.remove(); }, 3000);
    }

    // ===== 1. View Switching =====
    var navItems = document.querySelectorAll('.nav-item');
    var views = document.querySelectorAll('.view');
    var topbarTitle = document.getElementById('topbar-title');
    var chartInstances = [];
    var viewTitles = {
        'dashboard': '工作台首页',
        'strategy': '策略设定',
        'materials': '资料与信息卡',
        'viral': '爆款参考',
        'content': '内容矩阵',
        'performance': '效果反馈',
        'asset-library': '素材库',
        'image-gen': '图片生成',
        'video-production': '视频生产',
        'model-settings': '模型设置'
    };

    var viewLoaders = {
        'dashboard': loadDashboard,
        'materials': loadMaterials,
        'performance': loadPerformance,
        'content': loadContentMatrix,
        'viral': loadViralSamples,
        'asset-library': loadAssetLibrary,
        'model-settings': loadModelConfig,
        'image-gen': function () { loadPromptTemplates('image', 'image-gen-template'); loadImageJobs(); loadReferenceImages(); renderAssetTags('image-gen-prompt', 'asset-tags-container'); },
        'video-production': function () { loadPromptTemplates('video', 'video-gen-template'); loadVideoProduction(); renderAssetTags('video-brief', 'video-asset-tags-container'); },
    };

    function switchView(viewId) {
        navItems.forEach(function (item) { item.classList.remove('active'); });
        views.forEach(function (view) { view.classList.remove('active'); });

        var targetNav = document.querySelector('[data-view="' + viewId + '"]');
        var targetView = document.getElementById('view-' + viewId);
        if (targetNav) targetNav.classList.add('active');
        if (targetView) targetView.classList.add('active');
        if (topbarTitle && viewTitles[viewId]) topbarTitle.textContent = viewTitles[viewId];

        if (viewId === 'performance' && chartInstances.length > 0) {
            setTimeout(function () { chartInstances.forEach(function (c) { c.resize(); }); }, 100);
        }

        if (viewLoaders[viewId]) viewLoaders[viewId]();
        window.scrollTo(0, 0);
    }

    navItems.forEach(function (item) {
        item.addEventListener('click', function () {
            var viewId = item.getAttribute('data-view');
            if (viewId) switchView(viewId);
        });
    });

    // ===== 2. Priority Selectors =====
    document.querySelectorAll('.priority-select').forEach(function (select) {
        var options = select.querySelectorAll('.priority-option');
        options.forEach(function (option) {
            option.addEventListener('click', function (e) {
                e.stopPropagation();
                options.forEach(function (o) { o.classList.remove('selected'); });
                option.classList.add('selected');
            });
        });
    });

    // ===== 3. Tab Switching =====
    document.querySelectorAll('.tabs').forEach(function (group) {
        var tabs = group.querySelectorAll('.tab');
        tabs.forEach(function (tab) {
            tab.addEventListener('click', function () {
                tabs.forEach(function (t) { t.classList.remove('active'); });
                tab.classList.add('active');
            });
        });
    });

    // ===== 4. Mermaid Initialization =====
    if (typeof mermaid !== 'undefined') {
        mermaid.initialize({
            startOnLoad: true,
            theme: 'neutral',
            securityLevel: 'loose',
            flowchart: { curve: 'basis', padding: 20, nodeSpacing: 40, rankSpacing: 40 }
        });
    }

    // ===== 5. Dashboard View Loader =====
    function loadDashboard() {
        apiClient('/dashboard/stats').then(function (data) {
            var statCards = document.querySelectorAll('#view-dashboard .stat-card-value');
            if (statCards[0]) statCards[0].textContent = data.activeProjects;
            if (statCards[1]) statCards[1].textContent = data.generatedContents;
            if (statCards[2]) statCards[2].textContent = data.viralSamples;
            if (statCards[3]) statCards[3].textContent = data.performanceRecords;

            var trendSpans = document.querySelectorAll('#view-dashboard .stat-card-trend');
            if (trendSpans[0]) trendSpans[0].textContent = '+1 本周新增';

            var activityList = document.querySelector('#view-dashboard .activity-list');
            if (activityList && data.recentActivities) {
                activityList.innerHTML = data.recentActivities.map(function (a) {
                    return '<li class="activity-item">' +
                        '<div class="activity-item-dot"></div>' +
                        '<div class="activity-item-content">' +
                        '<div class="activity-item-text">' + escapeHtml(a.text) + '</div>' +
                        '<div class="activity-item-time">' + escapeHtml(a.time) + '</div>' +
                        '</div></li>';
                }).join('');
            }
        }).catch(function (err) {
            console.error('加载仪表盘数据失败:', err);
        });
    }

    // ===== 6a. Materials View Loader =====
    var materialsCurrentProjectId = null;

    function loadMaterials() {
        apiClient('/projects').then(function (projects) {
            if (projects.length === 0) {
                showToast('暂无项目，请先新建项目', 'error');
                return;
            }
            materialsCurrentProjectId = projects[0].id;
            loadFileList();
            loadProductInfoCard();
        }).catch(function (err) {
            console.error('加载资料页失败:', err);
        });
    }

    function loadFileList() {
        if (!materialsCurrentProjectId) return;
        apiClient('/projects/' + materialsCurrentProjectId + '/files').then(function (files) {
            renderFileTable(files);
        }).catch(function (err) {
            console.error('加载文件列表失败:', err);
        });
    }

    function renderFileTable(files) {
        var tbody = document.getElementById('materials-file-list');
        if (!tbody) return;
        if (!files || files.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:2rem;">暂无已上传文件，请点击上方上传区域添加资料</td></tr>';
            return;
        }
        var statusBadgeMap = { 'pending': 'badge-muted', 'parsing': 'badge-orange', 'parsed': 'badge-green', 'failed': 'badge-red' };
        var statusLabelMap = { 'pending': '待解析', 'parsing': '解析中', 'parsed': '已解析', 'failed': '解析失败' };
        tbody.innerHTML = files.map(function (f) {
            var badgeClass = statusBadgeMap[f.status] || 'badge-muted';
            var statusLabel = statusLabelMap[f.status] || f.status;
            var parseBtn = f.status === 'parsing'
                ? '<button class="btn btn-sm" disabled>解析中...</button>'
                : '<button class="btn btn-sm btn-primary" onclick="window.__analyzeFile(\'' + f.id + '\')">解析</button>';
            return '<tr>' +
                '<td><strong>' + escapeHtml(f.filename) + '</strong></td>' +
                '<td><span class="badge badge-blue">' + escapeHtml(f.type) + '</span></td>' +
                '<td>' + escapeHtml(f.size) + '</td>' +
                '<td>' + new Date(f.uploadedAt).toLocaleString('zh-CN') + '</td>' +
                '<td><span class="badge ' + badgeClass + '">' + statusLabel + (f.llmUsed ? ' (大模型)' : '') + '</span></td>' +
                '<td>' + parseBtn + ' <button class="btn btn-sm" onclick="window.__deleteFile(\'' + f.id + '\')">删除</button></td>' +
                '</tr>';
        }).join('');
    }

    // Expose delete file function globally (called from inline onclick)
    window.__deleteFile = function (fileId) {
        apiClient('/source-files/' + fileId, { method: 'DELETE' }).then(function () {
            showToast('文件已删除');
            loadFileList();
        }).catch(function (err) {
            showToast('删除失败：' + err.message, 'error');
        });
    };

    // Expose analyze single file function globally
    window.__analyzeFile = function (fileId) {
        showToast('正在调用大模型解析文件...', 'warning');
        apiClient('/source-files/' + fileId + '/analyze', { method: 'POST' }).then(function (result) {
            showToast(result.message);
            loadFileList();
            loadProductInfoCard();
        }).catch(function (err) {
            showToast('解析失败：' + err.message, 'error');
            loadFileList();
        });
    };

    function loadProductInfoCard() {
        if (!materialsCurrentProjectId) return;
        apiClient('/projects/' + materialsCurrentProjectId).then(function (project) {
            var card = project.productInfoCard;
            // HTML ID 使用 'name'，后端字段使用 'productName'，需要映射
            var fieldMap = {
                'name': 'productName',
                'targetUsers': 'targetUsers',
                'corePainPoints': 'corePainPoints',
                'coreFeatures': 'coreFeatures',
                'useCases': 'useCases',
                'differentiation': 'differentiation',
                'evidence': 'evidence',
                'missingInfo': 'missingInfo',
                'brandTone': 'brandTone',
                'priceRange': 'priceRange',
                'visualStyle': 'visualStyle',
                'coreSlogan': 'coreSlogan',
                'competitorDiff': 'competitorDiff',
                'keySellingPoints': 'keySellingPoints',
                'emotionalTrigger': 'emotionalTrigger'
            };
            Object.keys(fieldMap).forEach(function (htmlField) {
                var backendField = fieldMap[htmlField];
                var el = document.getElementById('product-field-' + htmlField);
                if (el) {
                    el.textContent = card ? (card[backendField] || '暂无数据') : '暂无数据，请点击「重新解析」生成';
                    el.contenteditable = 'false';
                }
            });
            var badge = document.getElementById('product-card-badge');
            if (badge) badge.textContent = card ? 'AI 自动生成' : '待生成';
        }).catch(function (err) {
            console.error('加载产品信息卡失败:', err);
        });
    }

    // Upload area click handler
    var uploadArea = document.getElementById('upload-area');
    var fileInput = document.getElementById('file-input-upload');
    if (uploadArea && fileInput) {
        uploadArea.addEventListener('click', function () {
            fileInput.click();
        });
        uploadArea.addEventListener('dragover', function (e) {
            e.preventDefault();
            uploadArea.style.borderColor = 'var(--accent)';
        });
        uploadArea.addEventListener('dragleave', function (e) {
            e.preventDefault();
            uploadArea.style.borderColor = '';
        });
        uploadArea.addEventListener('drop', function (e) {
            e.preventDefault();
            uploadArea.style.borderColor = '';
            if (e.dataTransfer.files.length > 0) {
                uploadFiles(e.dataTransfer.files);
            }
        });
        fileInput.addEventListener('change', function () {
            if (fileInput.files.length > 0) {
                uploadFiles(fileInput.files);
            }
            fileInput.value = '';
        });
    }

    function uploadFiles(fileListObj) {
        if (!materialsCurrentProjectId) {
            showToast('暂无项目，请先新建项目', 'error');
            return;
        }
        var files = Array.from(fileListObj);
        var uploaded = 0;
        var failed = 0;
        function uploadNext(index) {
            if (index >= files.length) {
                if (failed === 0) {
                    showToast('成功上传 ' + uploaded + ' 个文件');
                } else {
                    showToast('上传完成：成功 ' + uploaded + ' 个，失败 ' + failed + ' 个（请检查文件大小是否超过 100MB 限制）', 'warning');
                }
                loadFileList();
                return;
            }
            var formData = new FormData();
            formData.append('file', files[index]);
            fetch(API_BASE + '/projects/' + materialsCurrentProjectId + '/files', {
                method: 'POST',
                body: formData
            }).then(function (res) {
                if (!res.ok) {
                    return res.json().then(function (err) {
                        throw new Error(err.error || err.message || '上传失败（HTTP ' + res.status + '）');
                    }).catch(function () {
                        throw new Error('上传失败（HTTP ' + res.status + '）');
                    });
                }
                return res.json();
            }).then(function () {
                uploaded++;
                uploadNext(index + 1);
            }).catch(function (err) {
                console.error('文件上传失败:', err.message);
                failed++;
                uploadNext(index + 1);
            });
        }
        showToast('正在上传 ' + files.length + ' 个文件...', 'warning');
        uploadNext(0);
    }

    // Batch analyze button - calls LLM to parse all pending/failed files
    var btnBatchAnalyze = document.getElementById('btn-batch-analyze');
    if (btnBatchAnalyze) {
        btnBatchAnalyze.addEventListener('click', function () {
            if (!materialsCurrentProjectId) {
                showToast('暂无项目', 'error');
                return;
            }
            showToast('正在调用大模型批量解析全部文件...', 'warning');
            apiClient('/projects/' + materialsCurrentProjectId + '/analyze', {
                method: 'POST'
            }).then(function (result) {
                showToast(result.message);
                loadFileList();
                loadProductInfoCard();
            }).catch(function (err) {
                showToast('批量解析失败：' + err.message, 'error');
                loadFileList();
            });
        });
    }

    // Re-analyze button (same as batch analyze)
    var btnReAnalyze = document.getElementById('btn-re-analyze');
    if (btnReAnalyze) {
        btnReAnalyze.addEventListener('click', function () {
            if (!materialsCurrentProjectId) {
                showToast('暂无项目', 'error');
                return;
            }
            showToast('正在调用大模型重新解析全部文件...', 'warning');
            apiClient('/projects/' + materialsCurrentProjectId + '/analyze', {
                method: 'POST'
            }).then(function (result) {
                showToast(result.message);
                loadProductInfoCard();
                loadFileList();
            }).catch(function (err) {
                showToast('解析失败：' + err.message, 'error');
                loadFileList();
            });
        });
    }

    // 智能补全按钮
    var btnEnrichInfo = document.getElementById('btn-enrich-info');
    if (btnEnrichInfo) {
        btnEnrichInfo.addEventListener('click', function () {
            if (!materialsCurrentProjectId) {
                showToast('暂无项目', 'error');
                return;
            }
            btnEnrichInfo.disabled = true;
            btnEnrichInfo.textContent = '补全中...';
            showToast('正在基于已有信息智能补全...', 'warning');
            apiClient('/projects/' + materialsCurrentProjectId + '/enrich-info', {
                method: 'POST'
            }).then(function (result) {
                showToast(result.message);
                loadProductInfoCard();
            }).catch(function (err) {
                showToast('补全失败：' + err.message, 'error');
            }).finally(function () {
                btnEnrichInfo.disabled = false;
                btnEnrichInfo.textContent = '智能补全';
            });
        });
    }

    // Product info card edit/save/cancel
    var productEditMode = false;
    var btnEditProductCard = document.getElementById('btn-edit-product-card');
    var btnSaveProductCard = document.getElementById('btn-save-product-card');
    var btnCancelEditCard = document.getElementById('btn-cancel-edit-card');

    function toggleProductEditMode(editing) {
        productEditMode = editing;
        var fields = document.querySelectorAll('#product-info-grid [contenteditable]');
        fields.forEach(function (el) {
            el.contentEditable = editing ? 'true' : 'false';
            if (editing) {
                el.style.background = 'rgba(37, 99, 235, 0.03)';
                el.style.outline = '1px dashed var(--accent)';
                el.style.cursor = 'text';
            } else {
                el.style.background = '';
                el.style.outline = '';
                el.style.cursor = '';
            }
        });
        if (btnEditProductCard) btnEditProductCard.style.display = editing ? 'none' : '';
        if (btnReAnalyze) btnReAnalyze.style.display = editing ? 'none' : '';
        if (btnSaveProductCard) btnSaveProductCard.style.display = editing ? '' : 'none';
        if (btnCancelEditCard) btnCancelEditCard.style.display = editing ? '' : 'none';
    }

    if (btnEditProductCard) {
        btnEditProductCard.addEventListener('click', function () {
            toggleProductEditMode(true);
            showToast('已进入编辑模式，可直接修改各字段内容');
        });
    }

    if (btnCancelEditCard) {
        btnCancelEditCard.addEventListener('click', function () {
            toggleProductEditMode(false);
            loadProductInfoCard(); // Reload original data
            showToast('已取消编辑');
        });
    }

    if (btnSaveProductCard) {
        btnSaveProductCard.addEventListener('click', function () {
            if (!materialsCurrentProjectId) {
                showToast('暂无项目', 'error');
                return;
            }
            // HTML ID 使用 'name'，后端字段使用 'productName'，需要映射
            var fieldMap = {
                'name': 'productName',
                'targetUsers': 'targetUsers',
                'corePainPoints': 'corePainPoints',
                'coreFeatures': 'coreFeatures',
                'useCases': 'useCases',
                'differentiation': 'differentiation',
                'evidence': 'evidence',
                'missingInfo': 'missingInfo',
                'brandTone': 'brandTone',
                'priceRange': 'priceRange',
                'visualStyle': 'visualStyle',
                'coreSlogan': 'coreSlogan',
                'competitorDiff': 'competitorDiff',
                'keySellingPoints': 'keySellingPoints',
                'emotionalTrigger': 'emotionalTrigger'
            };
            var card = {};
            Object.keys(fieldMap).forEach(function (htmlField) {
                var el = document.getElementById('product-field-' + htmlField);
                card[fieldMap[htmlField]] = el ? el.textContent.trim() : '';
            });
            apiClient('/projects/' + materialsCurrentProjectId, {
                method: 'PATCH',
                body: { productInfoCard: card }
            }).then(function () {
                toggleProductEditMode(false);
                showToast('产品信息卡修改已保存！');
                loadProductInfoCard();
            }).catch(function (err) {
                showToast('保存失败：' + err.message, 'error');
            });
        });
    }

    // ===== 6c. AI Chat for Product Info Matching =====
    var chatConversationHistory = [];
    var chatMatchedFields = {};

    function appendChatMessage(role, content) {
        var container = document.getElementById('chat-messages');
        if (!container) return;
        var msgDiv = document.createElement('div');
        var isUser = role === 'user';
        msgDiv.style.cssText = 'padding:0.6rem 0.85rem;border-radius:8px;max-width:85%;white-space:pre-wrap;word-break:break-word;line-height:1.5;font-size:0.82rem;' +
            (isUser
                ? 'background:var(--accent);color:white;align-self:flex-end;margin-left:auto;'
                : 'background:var(--bg2);color:var(--ink);align-self:flex-start;border:1px solid var(--rule);');
        msgDiv.textContent = content;
        container.appendChild(msgDiv);
        container.scrollTop = container.scrollHeight;
    }

    function sendChatMessage() {
        var input = document.getElementById('chat-input');
        if (!input || !input.value.trim()) return;
        var message = input.value.trim();
        input.value = '';

        appendChatMessage('user', message);

        var sendBtn = document.getElementById('btn-send-chat');
        if (sendBtn) sendBtn.disabled = true;

        appendChatMessage('assistant', '正在思考...');

        apiClient('/projects/' + materialsCurrentProjectId + '/chat-match', {
            method: 'POST',
            body: {
                messages: chatConversationHistory,
                userMessage: message
            }
        }).then(function (result) {
            // Remove the "正在思考..." placeholder
            var container = document.getElementById('chat-messages');
            if (container && container.lastChild) {
                container.removeChild(container.lastChild);
            }
            appendChatMessage('assistant', result.reply);
            chatConversationHistory = result.conversationHistory || [];
            chatMatchedFields = result.matchedFields || {};

            // Show "apply matched fields" button if there are matched fields
            var applyBtn = document.getElementById('btn-apply-chat-info');
            if (applyBtn && Object.keys(chatMatchedFields).length > 0) {
                applyBtn.style.display = '';
            }

            if (sendBtn) sendBtn.disabled = false;
        }).catch(function (err) {
            // Remove the "正在思考..." placeholder
            var container = document.getElementById('chat-messages');
            if (container && container.lastChild) {
                container.removeChild(container.lastChild);
            }
            appendChatMessage('assistant', '抱歉，处理请求时出错：' + err.message);
            if (sendBtn) sendBtn.disabled = false;
        });
    }

    var btnSendChat = document.getElementById('btn-send-chat');
    if (btnSendChat) {
        btnSendChat.addEventListener('click', sendChatMessage);
    }

    var chatInput = document.getElementById('chat-input');
    if (chatInput) {
        chatInput.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendChatMessage();
            }
        });
    }

    var btnClearChat = document.getElementById('btn-clear-chat');
    if (btnClearChat) {
        btnClearChat.addEventListener('click', function () {
            chatConversationHistory = [];
            chatMatchedFields = {};
            var container = document.getElementById('chat-messages');
            if (container) container.innerHTML = '';
            var applyBtn = document.getElementById('btn-apply-chat-info');
            if (applyBtn) applyBtn.style.display = 'none';
            showToast('对话已清空');
        });
    }

    var btnApplyChatInfo = document.getElementById('btn-apply-chat-info');
    if (btnApplyChatInfo) {
        btnApplyChatInfo.addEventListener('click', function () {
            if (Object.keys(chatMatchedFields).length === 0) {
                showToast('暂无可应用的匹配结果', 'warning');
                return;
            }

            // Write matched fields to product info card fields
            var fieldMap = {
                productName: 'name',
                targetUsers: 'targetUsers',
                corePainPoints: 'corePainPoints',
                coreFeatures: 'coreFeatures',
                useCases: 'useCases',
                differentiation: 'differentiation',
                evidence: 'evidence',
                missingInfo: 'missingInfo',
                brandTone: 'brandTone',
                priceRange: 'priceRange',
                visualStyle: 'visualStyle',
                coreSlogan: 'coreSlogan',
                competitorDiff: 'competitorDiff',
                keySellingPoints: 'keySellingPoints',
                emotionalTrigger: 'emotionalTrigger'
            };

            var appliedCount = 0;
            Object.keys(chatMatchedFields).forEach(function (key) {
                var fieldId = fieldMap[key];
                if (!fieldId) return;
                var el = document.getElementById('product-field-' + fieldId);
                if (el) {
                    el.textContent = chatMatchedFields[key] || '';
                    appliedCount++;
                }
            });

            // Save to backend
            var card = {};
            Object.keys(fieldMap).forEach(function (apiField) {
                var localField = fieldMap[apiField];
                var el = document.getElementById('product-field-' + localField);
                card[apiField] = el ? el.textContent.trim() : '';
            });

            if (materialsCurrentProjectId) {
                apiClient('/projects/' + materialsCurrentProjectId, {
                    method: 'PATCH',
                    body: { productInfoCard: card }
                }).then(function () {
                    showToast('已应用 ' + appliedCount + ' 个匹配字段到产品信息卡并保存！');
                }).catch(function (err) {
                    showToast('匹配结果已填入信息卡，但保存失败：' + err.message, 'warning');
                });
            } else {
                showToast('已应用 ' + appliedCount + ' 个匹配字段到产品信息卡');
            }
        });
    }

    // ===== 6b. Performance View Loader ===== =====
    function loadPerformance() {
        apiClient('/dashboard/stats').then(function (data) {
            var statCards = document.querySelectorAll('#view-performance .stat-card-value');
            if (statCards[0]) statCards[0].textContent = formatNumber(data.totalViews);
            if (statCards[1]) statCards[1].textContent = formatNumber(data.totalLikes);
            if (statCards[2]) statCards[2].textContent = data.avgCompletionRate + '%';
            if (statCards[3]) statCards[3].textContent = data.avgScore.toFixed(1);
        }).catch(function () {});

        apiClient('/dashboard/platform-performance').then(function (perfData) {
            initPlatformChart(perfData);
        }).catch(function () {});

        apiClient('/dashboard/content-score-dimensions').then(function (dimData) {
            initContentRadarChart(dimData);
        }).catch(function () {});

        apiClient('/performance-records').then(function (records) {
            renderPerformanceTable(records);
        }).catch(function (err) {
            console.error('加载效果记录失败:', err);
        });
    }

    function renderPerformanceTable(records) {
        var tbody = document.querySelector('#view-performance table tbody');
        if (!tbody) return;
        if (!records || records.length === 0) {
            tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;color:var(--muted);padding:2rem;">暂无效果记录数据</td></tr>';
            return;
        }
        var platformBadgeMap = { '小红书': 'badge-purple', '抖音': 'badge-purple', '微信公众号': 'badge-blue', '微博': 'badge-blue' };
        var scoreBadgeMap = function (score) {
            if (score >= 8) return 'badge-green';
            if (score >= 7) return 'badge-orange';
            return 'badge-red';
        };
        tbody.innerHTML = records.map(function (r) {
            var badgeClass = platformBadgeMap[r.platform] || 'badge-muted';
            var scoreBadge = scoreBadgeMap(r.score);
            var promoteBtn = r.score >= 7
                ? '<button class="btn btn-sm" data-promote="' + r.id + '" style="font-size:11px;padding:2px 6px;border:1px solid var(--accent);color:var(--accent);">沉淀为样本</button>'
                : '<span style="color:var(--muted);font-size:11px;">-</span>';
            return '<tr>' +
                '<td><span class="badge ' + badgeClass + '">' + escapeHtml(r.platform) + '</span></td>' +
                '<td>' + escapeHtml(r.title) + '</td>' +
                '<td>' + formatNumber(r.views) + '</td>' +
                '<td>' + formatNumber(r.likes) + '</td>' +
                '<td>' + formatNumber(r.comments) + '</td>' +
                '<td>' + formatNumber(r.shares) + '</td>' +
                '<td>' + formatNumber(r.favorites) + '</td>' +
                '<td><span class="badge ' + scoreBadge + '">' + r.score.toFixed(1) + '</span></td>' +
                '<td>' + promoteBtn + '</td>' +
                '</tr>';
        }).join('');
        // 绑定沉淀为样本按钮事件
        tbody.querySelectorAll('[data-promote]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var recordId = this.getAttribute('data-promote');
                this.disabled = true;
                this.textContent = '沉淀中...';
                apiClient('/performance-records/promote-to-sample', {
                    method: 'POST',
                    body: { id: recordId }
                }).then(function (result) {
                    showToast(result.message);
                    loadViralSamples(); // 刷新样本列表
                }).catch(function (err) {
                    showToast('沉淀失败：' + err.message, 'error');
                }).finally(function () {
                    btn.disabled = false;
                    btn.textContent = '已沉淀';
                });
            });
        });
    }

    // ===== 7. Content Matrix View Loader =====
    function loadContentMatrix() {
        apiClient('/projects').then(function (projects) {
            if (projects.length === 0) return;
            var projectId = projects[0].id;
            return apiClient('/projects/' + projectId + '/contents');
        }).then(function (contents) {
            if (!contents) return;
            renderContentGrid(contents);
        }).catch(function (err) {
            console.error('加载内容矩阵失败:', err);
        });
    }

    function renderContentGrid(contents) {
        var grid = document.querySelector('#view-content .content-grid');
        if (!grid) return;
        if (!contents || contents.length === 0) {
            grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--muted);padding:3rem;">暂无生成内容，请先在策略设定中配置平台并点击「生成新内容」</div>';
            return;
        }
        var platformBadgeMap = { '小红书': 'badge-purple', '抖音': 'badge-purple', '微信公众号': 'badge-blue', '微博': 'badge-blue' };
        var priorityBadgeMap = { 'high': 'badge-orange', 'mid': 'badge-blue', 'low': 'badge-muted' };
        var priorityLabelMap = { 'high': '高优先级', 'mid': '中优先级', 'low': '低优先级' };
        var scoreClassMap = function (score) {
            if (score >= 8) return 'high';
            if (score >= 7) return 'medium';
            return 'low';
        };
        grid.innerHTML = contents.map(function (c) {
            var badgeClass = platformBadgeMap[c.platform] || 'badge-muted';
            var priorityBadge = priorityBadgeMap[c.priority] || 'badge-muted';
            var priorityLabel = priorityLabelMap[c.priority] || c.priority;
            var scoreClass = scoreClassMap(c.score);
            return '<div class="content-card" data-content-id="' + c.id + '" style="cursor:pointer;">' +
                '<div class="content-card-header">' +
                '<span class="badge ' + badgeClass + '">' + escapeHtml(c.platform) + '</span>' +
                '<span class="badge ' + priorityBadge + '">' + priorityLabel + '</span>' +
                '</div>' +
                '<div class="content-card-title">' + escapeHtml(c.title) + '</div>' +
                '<div class="content-card-excerpt" style="-webkit-line-clamp:unset;overflow:visible;">' + escapeHtml(c.excerpt) + '</div>' +
                '<div class="content-card-footer">' +
                '<div style="display:flex;gap:0.3rem;flex-wrap:wrap;">' +
                (c.imagePrompt ? '<span class="badge badge-green">文生图提示词</span>' : '') +
                (c.videoPrompt ? '<span class="badge badge-green">文生视频提示词</span>' : '') +
                (c.shortVideoScript ? '<span class="badge badge-green">短视频脚本</span>' : '') +
                (c.storyboard ? '<span class="badge badge-green">脚本分镜</span>' : '') +
                '</div>' +
                '<div class="content-card-score ' + scoreClass + '">' + (typeof c.score === 'number' ? c.score.toFixed(1) : '—') + '</div>' +
                '</div></div>';
        }).join('');

        // 点击卡片展开详情编辑
        grid.querySelectorAll('.content-card').forEach(function (card) {
            card.addEventListener('click', function () {
                var contentId = card.getAttribute('data-content-id');
                openContentDetail(contents.find(function (c) { return c.id === contentId; }));
            });
        });
    }

    // 内容详情弹窗
    function openContentDetail(content) {
        if (!content) return;
        var modal = document.getElementById('modal-content-detail');
        if (!modal) return;
        var VIDEO_PLATFORMS = ['抖音', '视频号', 'B站', '快手'];
        var isVideo = VIDEO_PLATFORMS.indexOf(content.platform) >= 0;

        // 填充内容
        var setVal = function (id, val) { var el = document.getElementById(id); if (el) el.value = val || ''; };
        var setText = function (id, val) { var el = document.getElementById(id); if (el) el.textContent = val || ''; };
        setText('detail-platform', content.platform);
        setText('detail-evidence', content.evidence || '');
        setVal('detail-title', content.title);
        setVal('detail-excerpt', content.excerpt);
        setVal('detail-finalText', content.finalText);
        setVal('detail-imagePrompt', content.imagePrompt);
        setVal('detail-videoPrompt', content.videoPrompt);
        setVal('detail-shortVideoScript', content.shortVideoScript);
        setVal('detail-storyboard', content.storyboard);

        // 根据平台类型显示/隐藏字段区域，并调整标签
        var videoFields = document.getElementById('detail-video-fields');
        var finalTextLabel = document.getElementById('detail-finalText-label');
        var imagePromptLabel = document.getElementById('detail-imagePrompt-label');
        if (videoFields) videoFields.style.display = isVideo ? '' : 'none';
        if (finalTextLabel) finalTextLabel.textContent = isVideo ? '视频描述文案' : '完整文案';
        if (imagePromptLabel) imagePromptLabel.textContent = isVideo ? '封面图提示词' : '文生图提示词';

        // 保存按钮
        var saveBtn = document.getElementById('btn-save-content-detail');
        if (saveBtn) {
            saveBtn.onclick = function () {
                var updates = {
                    title: document.getElementById('detail-title').value,
                    excerpt: document.getElementById('detail-excerpt').value,
                    finalText: document.getElementById('detail-finalText').value,
                    imagePrompt: document.getElementById('detail-imagePrompt').value,
                    videoPrompt: document.getElementById('detail-videoPrompt').value,
                    shortVideoScript: document.getElementById('detail-shortVideoScript').value,
                    storyboard: document.getElementById('detail-storyboard').value,
                };
                saveBtn.disabled = true; saveBtn.textContent = '保存中...';
                apiClient('/generated-content/' + content.id, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(updates)
                }).then(function () {
                    showToast('内容已保存');
                    closeModal('modal-content-detail');
                    loadContentMatrix();
                }).catch(function (err) {
                    showToast('保存失败: ' + err.message, 'error');
                }).then(function () {
                    saveBtn.disabled = false; saveBtn.textContent = '保存修改';
                });
            };
        }
        openModal('modal-content-detail');
    }

    // ===== 8. Viral Samples View Loader =====
    function loadViralSamples() {
        apiClient('/viral-samples').then(function (samples) {
            renderViralTable(samples);
        }).catch(function (err) {
            console.error('加载爆款样本失败:', err);
        });
        loadMultimodalInterfaceConfig();
    }

    function loadMultimodalInterfaceConfig() {
        apiClient('/multimodal-config').then(function (data) {
            if (!data.interfaces) return;
            var imgIface = data.interfaces.find(function (i) { return i.name === '图片识别'; });
            var vidIface = data.interfaces.find(function (i) { return i.name === '视频识别'; });

            if (imgIface) {
                var imgUrlEl = document.getElementById('image-recog-url');
                var imgModelEl = document.getElementById('image-recog-model');
                var imgBadge = document.getElementById('image-recog-status');
                if (imgUrlEl) imgUrlEl.value = imgIface.url || '未配置';
                if (imgModelEl) imgModelEl.value = imgIface.model || '未配置';
                if (imgBadge) {
                    imgBadge.textContent = imgIface.status === 'configured' ? '已配置' : '未配置';
                    imgBadge.className = 'badge ' + (imgIface.status === 'configured' ? 'badge-green' : 'badge-muted');
                }
            }
            if (vidIface) {
                var vidUrlEl = document.getElementById('video-recog-url');
                var vidModelEl = document.getElementById('video-recog-model');
                var vidBadge = document.getElementById('video-recog-status');
                if (vidUrlEl) vidUrlEl.value = vidIface.url || '未配置';
                if (vidModelEl) vidModelEl.value = vidIface.model || 'video_to_text';
                if (vidBadge) {
                    vidBadge.textContent = vidIface.status === 'configured' ? '已配置' : '未配置';
                    vidBadge.className = 'badge ' + (vidIface.status === 'configured' ? 'badge-green' : 'badge-muted');
                }
            }
        }).catch(function () {});
    }

    // 图片识别测试连接
    var btnTestImageRecog = document.getElementById('btn-test-image-recog');
    if (btnTestImageRecog) {
        btnTestImageRecog.addEventListener('click', function () {
            btnTestImageRecog.disabled = true;
            btnTestImageRecog.textContent = '测试中...';
            var resultEl = document.getElementById('image-recog-result');
            if (resultEl) {
                resultEl.style.display = 'block';
                resultEl.style.color = 'var(--muted)';
                resultEl.textContent = '正在调用模型设置中的视觉模型...';
            }
            apiClient('/multimodal-config/test-image', { method: 'POST', body: {} }).then(function (result) {
                if (resultEl) {
                    resultEl.style.color = result.success ? '#16a34a' : '#dc2626';
                    resultEl.textContent = result.message;
                }
            }).catch(function (err) {
                if (resultEl) {
                    resultEl.style.color = '#dc2626';
                    resultEl.textContent = '请求失败：' + err.message;
                }
            }).finally(function () {
                btnTestImageRecog.disabled = false;
                btnTestImageRecog.textContent = '测试连接';
            });
        });
    }

    // 视频识别测试连接
    var btnTestVideoRecog = document.getElementById('btn-test-video-recog');
    if (btnTestVideoRecog) {
        btnTestVideoRecog.addEventListener('click', function () {
            btnTestVideoRecog.disabled = true;
            btnTestVideoRecog.textContent = '测试中...';
            var resultEl = document.getElementById('video-recog-result');
            if (resultEl) {
                resultEl.style.display = 'block';
                resultEl.style.color = 'var(--muted)';
                resultEl.textContent = '正在调用模型设置中的视频识别接口...';
            }
            apiClient('/multimodal-config/test-video', { method: 'POST', body: {} }).then(function (result) {
                if (resultEl) {
                    resultEl.style.color = result.success ? '#16a34a' : '#dc2626';
                    resultEl.textContent = result.message;
                }
            }).catch(function (err) {
                if (resultEl) {
                    resultEl.style.color = '#dc2626';
                    resultEl.textContent = '请求失败：' + err.message;
                }
            }).finally(function () {
                btnTestVideoRecog.disabled = false;
                btnTestVideoRecog.textContent = '测试连接';
            });
        });
    }

    function renderViralTable(samples) {
        var tbody = document.querySelector('#view-viral table tbody');
        if (!tbody) return;
        if (!samples || samples.length === 0) {
            tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;color:var(--muted);padding:2rem;">暂无爆款样本数据</td></tr>';
            return;
        }
        var platformBadgeMap = { '小红书': 'badge-purple', '抖音': 'badge-purple', '微信公众号': 'badge-blue', '微博': 'badge-blue' };
        tbody.innerHTML = samples.map(function (s) {
            var badgeClass = platformBadgeMap[s.platform] || 'badge-muted';
            return '<tr>' +
                '<td><span class="badge ' + badgeClass + '">' + escapeHtml(s.platform) + '</span></td>' +
                '<td>' + escapeHtml(s.type) + '</td>' +
                '<td><strong>' + escapeHtml(s.title) + '</strong></td>' +
                '<td><a href="' + escapeHtml(s.sourceUrl) + '" target="_blank">' + escapeHtml(s.sourceUrl.replace(/https?:\/\//, '').substring(0, 30)) + '...</a></td>' +
                '<td>' + formatNumber(s.views) + '</td>' +
                '<td>' + formatNumber(s.likes) + '</td>' +
                '<td>' + formatNumber(s.comments) + '</td>' +
                '<td>' + formatNumber(s.shares) + '</td>' +
                '<td>' + formatNumber(s.favorites) + '</td>' +
                '</tr>';
        }).join('');
    }

    // ===== 9. Model Settings View Loader =====
    function loadModelConfig() {
        apiClient('/model-config').then(function (config) {
            var inputs = document.querySelectorAll('#view-model-settings .config-card input[type="text"], #view-model-settings .config-card input[type="password"], #view-model-settings .config-card input[type="number"]');
            var inputMap = {};
            inputs.forEach(function (input) {
                var label = input.closest('.form-group').querySelector('.form-label');
                if (label) inputMap[label.textContent.trim().toLowerCase()] = input;
            });

            if (inputMap['base url']) inputMap['base url'].value = config.baseUrl || '';
            if (inputMap['api key']) inputMap['api key'].value = config.apiKey ? '***' : '';
            if (inputMap['文本模型 text model']) inputMap['文本模型 text model'].value = config.textModel || '';
            if (inputMap['视觉模型 vision model']) inputMap['视觉模型 vision model'].value = config.visionModel || '';
            if (inputMap['超时时间 timeout (ms)']) inputMap['超时时间 timeout (ms)'].value = config.timeoutMs || '';
            if (inputMap['最大 token 数 max tokens']) inputMap['最大 token 数 max tokens'].value = config.maxTokens || '';
        }).catch(function (err) {
            console.error('加载模型配置失败:', err);
        });

        apiClient('/image-module-config').then(function (config) {
            var card = document.querySelectorAll('#view-model-settings .config-card')[1];
            if (!card) return;
            var inputs = card.querySelectorAll('input[type="text"], input[type="password"], input[type="number"]');
            var inputMap = {};
            inputs.forEach(function (input) {
                var label = input.closest('.form-group').querySelector('.form-label');
                if (label) inputMap[label.textContent.trim().toLowerCase()] = input;
            });

            if (inputMap['provider']) inputMap['provider'].value = config.provider || '';
            if (inputMap['base url']) inputMap['base url'].value = config.baseUrl || '';
            if (inputMap['api key']) inputMap['api key'].value = config.apiKey ? '***' : '';
            if (inputMap['model name']) inputMap['model name'].value = config.model || '';
        }).catch(function () {});

        // 加载视频生成模型配置
        apiClient('/video-module-config').then(function (config) {
            var card = document.querySelectorAll('#view-model-settings .config-card')[2];
            if (!card) return;
            var inputs = card.querySelectorAll('input[type="text"], input[type="password"], input[type="number"]');
            var inputMap = {};
            inputs.forEach(function (input) {
                var label = input.closest('.form-group').querySelector('.form-label');
                if (label) inputMap[label.textContent.trim().toLowerCase()] = input;
            });

            if (inputMap['provider']) inputMap['provider'].value = config.provider || '';
            if (inputMap['base url']) inputMap['base url'].value = config.baseUrl || '';
            if (inputMap['api key']) inputMap['api key'].value = config.apiKey ? '***' : '';
            if (inputMap['model name']) inputMap['model name'].value = config.model || '';
            if (inputMap['默认时长（秒）']) inputMap['默认时长（秒）'].value = config.defaultDuration || 30;
            // 设置分辨率下拉框
            var resSelect = card.querySelector('select');
            if (resSelect && config.defaultResolution) {
                var opts = resSelect.querySelectorAll('option');
                for (var i = 0; i < opts.length; i++) {
                    if (opts[i].textContent.trim() === config.defaultResolution) {
                        resSelect.selectedIndex = i;
                        break;
                    }
                }
            }
        }).catch(function () {});

        apiClient('/multimodal-config').then(function (data) {
            var tbody = document.querySelector('#view-model-settings .card:last-of-type table tbody');
            if (!tbody || !data.interfaces) return;
            var statusBadgeMap = { 'configured': 'badge-green', 'pending_review': 'badge-orange', 'unconfigured': 'badge-muted' };
            var statusLabelMap = { 'configured': '已配置', 'pending_review': '待核对路径', 'unconfigured': '未配置' };
            tbody.innerHTML = data.interfaces.map(function (iface) {
                var statusBadge = statusBadgeMap[iface.status] || 'badge-muted';
                var statusLabel = statusLabelMap[iface.status] || iface.status;
                return '<tr>' +
                    '<td><strong>' + escapeHtml(iface.name) + '</strong></td>' +
                    '<td>' + escapeHtml(iface.type) + '</td>' +
                    '<td><code>' + escapeHtml(iface.url.replace(/https?:\/\/[^/]+/, '...')) + '</code></td>' +
                    '<td><code>' + escapeHtml(iface.model) + '</code></td>' +
                    '<td><span class="badge ' + statusBadge + '">' + statusLabel + '</span></td>' +
                    '</tr>';
            }).join('');
        }).catch(function () {});
    }

    // ===== 10. Image Generation View Loader =====
    function buildImageUrl(resultUrl) {
        if (!resultUrl) return null;
        var parts = resultUrl.split('/');
        return API_BASE + '/image-module/assets/' + parts.map(encodeURIComponent).join('/') + '/file';
    }

    function loadImageJobs() {
        apiClient('/image-module/jobs').then(function (jobs) {
            var history = document.getElementById('image-history-grid');
            var countBadge = document.getElementById('image-history-count');
            if (!history) return;

            // 过滤掉降级模式生成的占位图，只显示真实生成的图片
            var validJobs = (jobs || []).filter(function (j) {
                return j.resultUrl && j.status === 'done' && !j.degraded;
            });

            if (countBadge) countBadge.textContent = validJobs.length + ' 张';

            if (validJobs.length === 0) {
                history.innerHTML = '<p class="muted">暂无生成历史</p>';
                return;
            }

            history.innerHTML = '<div class="gallery-grid">' + validJobs.slice(0, 20).map(function (job, i) {
                var promptShort = escapeHtml((job.prompt || '').substring(0, 50));
                var imgSrc = buildImageUrl(job.resultUrl);
                var provider = job.provider || 'unknown';
                var rating = job.rating || 0;
                var starsHtml = '<div class="star-rating">';
                for (var s = 1; s <= 5; s++) {
                    starsHtml += '<span class="star ' + (s <= rating ? 'active' : '') + '" data-star-job="' + job.id + '" data-star-value="' + s + '">&#9733;</span>';
                }
                starsHtml += '</div>';
                return '<div class="gallery-item" data-job-id="' + escapeHtml(job.id) + '" data-img-src="' + escapeHtml(imgSrc) + '">' +
                    '<img src="' + imgSrc + '" alt="' + promptShort + '" loading="lazy" onerror="this.parentElement.remove()">' +
                    '<div class="gallery-item-info">' +
                    '<div class="gallery-prompt" title="' + escapeHtml(job.prompt || '') + '">' + promptShort + '</div>' +
                    '<div class="gallery-meta"><span>' + escapeHtml(provider) + '</span>' + starsHtml + '</div>' +
                    '<div class="gallery-item-actions">' +
                    '<button class="btn btn-sm" data-gallery-action="variant" data-job-id="' + job.id + '">变体</button>' +
                    '<button class="btn btn-sm" data-gallery-action="download" data-img-src="' + escapeHtml(imgSrc) + '">下载</button>' +
                    '<button class="btn btn-sm" data-gallery-action="save-asset" data-job-id="' + job.id + '">沉淀</button>' +
                    '</div></div></div>';
            }).join('') + '</div>';

            // 点击画廊卡片时更新预览区
            history.querySelectorAll('.gallery-item').forEach(function (item) {
                item.addEventListener('click', function (e) {
                    if (e.target.closest('[data-gallery-action]') || e.target.closest('.star')) return;
                    var preview = document.getElementById('image-preview-main');
                    if (preview) {
                        var src = this.getAttribute('data-img-src');
                        var jobId = this.getAttribute('data-job-id');
                        preview.innerHTML = '<img src="' + src + '" alt="生成结果" style="width:100%;height:100%;object-fit:cover;" onerror="this.remove()">';
                        preview.setAttribute('data-current-job-id', jobId);
                    }
                });
            });

            // 星级评分点击事件
            history.querySelectorAll('.star').forEach(function (star) {
                star.addEventListener('click', function (e) {
                    e.stopPropagation();
                    var jobId = this.getAttribute('data-star-job');
                    var value = parseInt(this.getAttribute('data-star-value'));
                    apiClient('/image-module/jobs/' + jobId + '/rate', { method: 'POST', body: { rating: value } })
                        .then(function () { showToast('评分已保存：' + value + ' 星'); loadImageJobs(); })
                        .catch(function () { showToast('评分失败', 'error'); });
                });
            });

            // 变体按钮：点击后填入 Prompt 并可修改后重新生成
            history.querySelectorAll('[data-gallery-action="variant"]').forEach(function (btn) {
                btn.addEventListener('click', function (e) {
                    e.stopPropagation();
                    var jobId = this.getAttribute('data-job-id');
                    apiClient('/image-module/jobs').then(function (jobs) {
                        var job = (jobs || []).find(function (j) { return j.id === jobId; });
                        if (job && job.prompt) {
                            var promptInput = document.getElementById('image-gen-prompt');
                            if (promptInput) {
                                promptInput.value = job.prompt + '，变体风格';
                                promptInput.dispatchEvent(new Event('input'));
                                promptInput.focus();
                                showToast('Prompt 已填入，可修改后重新生成');
                            }
                        }
                    });
                });
            });

            // 下载按钮
            history.querySelectorAll('[data-gallery-action="download"]').forEach(function (btn) {
                btn.addEventListener('click', function (e) {
                    e.stopPropagation();
                    var imgSrc = this.getAttribute('data-img-src');
                    if (imgSrc) {
                        var a = document.createElement('a');
                        a.href = imgSrc;
                        a.download = 'generated-image-' + Date.now() + '.png';
                        a.click();
                    }
                });
            });

            // 沉淀按钮：将生成结果添加到素材库
            history.querySelectorAll('[data-gallery-action="save-asset"]').forEach(function (btn) {
                btn.addEventListener('click', function (e) {
                    e.stopPropagation();
                    var jobId = this.getAttribute('data-job-id');
                    apiClient('/image-module/jobs').then(function (jobs) {
                        var job = (jobs || []).find(function (j) { return j.id === jobId; });
                        if (job) {
                            apiClient('/asset-library', { method: 'POST', body: {
                                category: 'product',
                                name: '生成图片_' + (job.prompt || '').substring(0, 20),
                                description: job.prompt || '',
                                keywords: ['AI生成'],
                                imageUrl: buildImageUrl(job.resultUrl)
                            }}).then(function () { showToast('已沉淀到素材库'); })
                              .catch(function () { showToast('沉淀失败', 'error'); });
                        }
                    });
                });
            });

            // 自动将最新的成功图片显示到预览区（仅当预览区无图片时）
            var preview = document.getElementById('image-preview-main');
            var previewHasImg = preview && preview.querySelector('img');
            if (preview && !previewHasImg) {
                var latest = validJobs[0];
                var latestSrc = buildImageUrl(latest.resultUrl);
                if (latestSrc) {
                    preview.innerHTML = '<img src="' + latestSrc + '" alt="生成结果" style="width:100%;height:100%;object-fit:cover;" onerror="this.remove()">';
                    preview.setAttribute('data-current-job-id', latest.id);
                }
            }
        }).catch(function () {});
    }

    // ===== 10b. Reference Image Upload & Management =====
    var selectedRefImageIds = [];

    function loadReferenceImages() {
        apiClient('/image-module/reference-images').then(function (images) {
            renderReferenceImages(images || []);
        }).catch(function () {
            renderReferenceImages([]);
        });
    }

    function renderReferenceImages(images) {
        var container = document.getElementById('ref-image-preview');
        var badge = document.getElementById('ref-image-count-badge');
        if (!container) return;

        // Sync selectedRefImageIds with what's on the server
        selectedRefImageIds = images.map(function (img) { return img.id; });
        if (badge) badge.textContent = images.length + ' / 8 张';

        if (images.length === 0) {
            container.innerHTML = '';
            return;
        }

        container.innerHTML = images.map(function (img) {
            var imgSrc = API_BASE + '/image-module/assets/' + img.url.split('/').map(encodeURIComponent).join('/') + '/file';
            return '<div style="position:relative;width:72px;height:72px;border-radius:6px;overflow:hidden;border:1px solid var(--rule);">' +
                '<img src="' + imgSrc + '" style="width:100%;height:100%;object-fit:cover;" onerror="this.style.display=\'none\'">' +
                '<button data-ref-id="' + escapeHtml(img.id) + '" class="ref-delete-btn" style="position:absolute;top:2px;right:2px;background:rgba(0,0,0,0.6);color:#fff;border:none;border-radius:50%;width:18px;height:18px;font-size:12px;cursor:pointer;line-height:1;padding:0;">&times;</button>' +
                '</div>';
        }).join('');

        // Attach delete handlers
        container.querySelectorAll('.ref-delete-btn').forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                var refId = this.getAttribute('data-ref-id');
                apiClient('/image-module/reference-images/' + refId, { method: 'DELETE' }).then(function () {
                    showToast('参考图已删除');
                    loadReferenceImages();
                }).catch(function (err) {
                    showToast('删除失败：' + err.message, 'error');
                });
            });
        });
    }

    function uploadReferenceImages(files) {
        if (!files || files.length === 0) return;
        var formData = new FormData();
        for (var i = 0; i < files.length; i++) {
            formData.append('images', files[i]);
        }
        showToast('正在上传参考图...', 'warning');
        fetch(API_BASE + '/image-module/reference-images', {
            method: 'POST',
            body: formData
        }).then(function (resp) {
            return resp.json();
        }).then(function (data) {
            if (data.files && data.files.length > 0) {
                showToast('参考图上传成功（' + data.files.length + ' 张）');
                loadReferenceImages();
            } else {
                showToast('上传失败：未收到文件', 'error');
            }
        }).catch(function (err) {
            showToast('上传失败：' + err.message, 'error');
        });
    }

    // 参考图上传区域交互
    var refUploadArea = document.getElementById('ref-upload-area');
    var refFileInput = document.getElementById('ref-file-input');
    if (refUploadArea && refFileInput) {
        refUploadArea.addEventListener('click', function () {
            refFileInput.click();
        });
        refFileInput.addEventListener('change', function () {
            if (this.files && this.files.length > 0) {
                uploadReferenceImages(this.files);
                this.value = ''; // Reset for re-upload
            }
        });
        // Drag & drop
        refUploadArea.addEventListener('dragover', function (e) {
            e.preventDefault();
            refUploadArea.style.borderColor = 'var(--accent)';
        });
        refUploadArea.addEventListener('dragleave', function (e) {
            e.preventDefault();
            refUploadArea.style.borderColor = '';
        });
        refUploadArea.addEventListener('drop', function (e) {
            e.preventDefault();
            refUploadArea.style.borderColor = '';
            var files = e.dataTransfer.files;
            if (files && files.length > 0) {
                uploadReferenceImages(files);
            }
        });
    }

    // 清空提示词按钮
    var btnClearPrompt = document.getElementById('btn-clear-prompt');
    if (btnClearPrompt) {
        btnClearPrompt.addEventListener('click', function () {
            var ta = document.getElementById('image-gen-prompt');
            if (ta) ta.value = '';
        });
    }

    // ===== 图片生成 @自动补全 =====
    (function () {
        var imagePromptInput = document.getElementById('image-gen-prompt');
        var assetDropdown = null;
        var debounceTimer = null;

        if (imagePromptInput) {
            // 创建下拉列表元素
            assetDropdown = document.createElement('div');
            assetDropdown.id = 'asset-dropdown';
            assetDropdown.style.cssText = 'position:absolute;z-index:1000;background:var(--bg-card);border:1px solid var(--border);border-radius:8px;max-height:240px;overflow-y:auto;width:320px;box-shadow:0 4px 12px rgba(0,0,0,0.15);display:none;padding:0.25rem;';
            imagePromptInput.parentElement.style.position = 'relative';
            imagePromptInput.parentElement.appendChild(assetDropdown);

            imagePromptInput.addEventListener('input', function () {
                var val = this.value;
                var cursorPos = this.selectionStart;
                // 检查光标前是否有 @
                var textBeforeCursor = val.substring(0, cursorPos);
                var atMatch = textBeforeCursor.match(/@(\S*)$/);
                if (atMatch) {
                    var query = atMatch[1].toLowerCase();
                    // 防抖处理：300ms 内不重复请求
                    clearTimeout(debounceTimer);
                    debounceTimer = setTimeout(function () {
                        apiClient('/asset-library?search=' + encodeURIComponent(query)).then(function (items) {
                            if (!items || items.length === 0) {
                                assetDropdown.style.display = 'none';
                                return;
                            }
                            var categoryLabels = { product: '产品', character: '人物', scene: '场景', style: '风格' };
                            var categoryGroups = {};
                            items.slice(0, 12).forEach(function (a) {
                                var group = categoryLabels[a.category] || '其他';
                                if (!categoryGroups[group]) categoryGroups[group] = [];
                                categoryGroups[group].push(a);
                            });
                            var html = '';
                            Object.keys(categoryGroups).forEach(function (group) {
                                html += '<div style="padding:2px 8px;font-size:11px;color:var(--muted);font-weight:600;">' + group + '</div>';
                                categoryGroups[group].forEach(function (a) {
                                    var desc = (a.description || '').substring(0, 40);
                                    html += '<div class="asset-dropdown-item" data-asset-name="' + a.name + '" style="padding:4px 8px;cursor:pointer;border-radius:4px;font-size:13px;display:flex;flex-direction:column;gap:1px;" onmouseover="this.style.background=\'var(--bg-tertiary)\'" onmouseout="this.style.background=\'transparent\'">' +
                                        '<span style="font-weight:600;">@' + a.name + '</span>' +
                                        (desc ? '<span style="font-size:11px;color:var(--muted);">' + desc + '...</span>' : '') +
                                        '</div>';
                                });
                            });
                            assetDropdown.innerHTML = html;
                            // 定位下拉框
                            var rect = imagePromptInput.getBoundingClientRect();
                            var parentRect = imagePromptInput.parentElement.getBoundingClientRect();
                            assetDropdown.style.top = (rect.bottom - parentRect.top + 2) + 'px';
                            assetDropdown.style.left = (rect.left - parentRect.left) + 'px';
                            assetDropdown.style.display = 'block';

                            // 绑定选择事件
                            assetDropdown.querySelectorAll('.asset-dropdown-item').forEach(function (item) {
                                item.addEventListener('mousedown', function (e) {
                                    e.preventDefault();
                                    var assetName = this.getAttribute('data-asset-name');
                                    // 替换 @部分为 @素材名
                                    var input = imagePromptInput;
                                    var inputVal = input.value;
                                    var cursor = input.selectionStart;
                                    var before = inputVal.substring(0, cursor);
                                    var after = inputVal.substring(cursor);
                                    var newBefore = before.replace(/@\S*$/, '@' + assetName + ' ');
                                    input.value = newBefore + after;
                                    var newCursor = newBefore.length;
                                    input.selectionStart = input.selectionEnd = newCursor;
                                    input.focus();
                                    assetDropdown.style.display = 'none';
                                });
                            });
                        });
                    }, 300);
                } else {
                    clearTimeout(debounceTimer);
                    assetDropdown.style.display = 'none';
                }
            });

            // 点击外部关闭下拉
            document.addEventListener('click', function (e) {
                if (assetDropdown && !assetDropdown.contains(e.target) && e.target !== imagePromptInput) {
                    assetDropdown.style.display = 'none';
                }
            });
        }
    })();

    // ===== Prompt 模板选择器 =====
    function loadPromptTemplates(category, selectId) {
        var select = document.getElementById(selectId);
        if (!select) return;
        apiClient('/prompt-templates?category=' + category).then(function (templates) {
            var current = select.value;
            var html = '<option value="">-- 选择模板（可选）--</option>';
            (templates || []).forEach(function (t) {
                var label = t.name;
                if (t.platform) label += ' [' + t.platform + ']';
                html += '<option value="' + escapeHtml(t.id) + '">' + escapeHtml(label) + '</option>';
            });
            select.innerHTML = html;
            if (current) select.value = current;
        }).catch(function () {});
    }

    // 图片生成模板选择
    var imageTemplateSelect = document.getElementById('image-gen-template');
    if (imageTemplateSelect) {
        imageTemplateSelect.addEventListener('change', function () {
            var templateId = this.value;
            var promptInput = document.getElementById('image-gen-prompt');
            if (!templateId || !promptInput) return;
            // 获取所有模板找到对应 content
            apiClient('/prompt-templates?category=image').then(function (templates) {
                var tpl = (templates || []).find(function (t) { return t.id === templateId; });
                if (tpl && tpl.content) {
                    if (promptInput.value.trim() && !confirm('选择模板将替换当前 Prompt 内容，是否继续？')) {
                        imageTemplateSelect.value = '';
                        return;
                    }
                    promptInput.value = tpl.content;
                    promptInput.dispatchEvent(new Event('input'));
                    showToast('已应用模板：' + tpl.name);
                }
            });
        });
    }

    // 视频生成模板选择
    var videoTemplateSelect = document.getElementById('video-gen-template');
    if (videoTemplateSelect) {
        videoTemplateSelect.addEventListener('change', function () {
            var templateId = this.value;
            var briefInput = document.getElementById('video-brief');
            if (!templateId || !briefInput) return;
            apiClient('/prompt-templates?category=video').then(function (templates) {
                var tpl = (templates || []).find(function (t) { return t.id === templateId; });
                if (tpl && tpl.content) {
                    if (briefInput.value.trim() && !confirm('选择模板将替换当前 Brief 内容，是否继续？')) {
                        videoTemplateSelect.value = '';
                        return;
                    }
                    briefInput.value = tpl.content;
                    briefInput.dispatchEvent(new Event('input'));
                    showToast('已应用模板：' + tpl.name);
                }
            });
        });
    }

    // ===== 素材标签可视化 =====
    var categoryColors = { product: 'asset-tag-product', character: 'asset-tag-character', scene: 'asset-tag-scene', style: 'asset-tag-style' };
    var categoryLabels = { product: '产品', character: '人物', scene: '场景', style: '风格' };

    function renderAssetTags(textareaId, containerId) {
        var textarea = document.getElementById(textareaId);
        var container = document.getElementById(containerId);
        if (!textarea || !container) return;
        var text = textarea.value;
        var mentions = text.match(/@(\S{1,20})/g) || [];
        if (mentions.length === 0) { container.innerHTML = ''; return; }
        // 去重
        var unique = [];
        mentions.forEach(function (m) { if (unique.indexOf(m) === -1) unique.push(m); });
        // 异步获取素材信息来匹配分类
        apiClient('/asset-library').then(function (assets) {
            var assetMap = {};
            (assets || []).forEach(function (a) { assetMap[a.name] = a; });
            var html = '';
            unique.forEach(function (m) {
                var name = m.substring(1); // 去掉 @
                var asset = assetMap[name];
                var colorClass = asset ? (categoryColors[asset.category] || 'asset-tag-product') : 'asset-tag-product';
                var catLabel = asset ? (categoryLabels[asset.category] || '') : '';
                html += '<span class="asset-tag ' + colorClass + '" data-asset-mention="' + escapeHtml(m) + '" title="' + escapeHtml(catLabel + ': ' + name) + '">' +
                    escapeHtml(catLabel ? catLabel + ' ' : '') + escapeHtml(m) +
                    '<span class="remove-tag" data-remove-mention="' + escapeHtml(m) + '">&times;</span></span>';
            });
            container.innerHTML = html;
            // 绑定删除事件
            container.querySelectorAll('.remove-tag').forEach(function (btn) {
                btn.addEventListener('click', function (e) {
                    e.stopPropagation();
                    var mention = this.getAttribute('data-remove-mention');
                    var re = new RegExp(mention.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*', 'g');
                    textarea.value = textarea.value.replace(re, '');
                    textarea.dispatchEvent(new Event('input'));
                });
            });
        });
    }

    // 监听图片生成 Prompt 的 input 事件
    var imagePromptForTags = document.getElementById('image-gen-prompt');
    if (imagePromptForTags) {
        var tagDebounce;
        imagePromptForTags.addEventListener('input', function () {
            clearTimeout(tagDebounce);
            tagDebounce = setTimeout(function () {
                renderAssetTags('image-gen-prompt', 'asset-tags-container');
            }, 200);
        });
    }

    // 监听视频 Brief 的 input 事件
    var videoBriefForTags = document.getElementById('video-brief');
    if (videoBriefForTags) {
        var videoTagDebounce;
        videoBriefForTags.addEventListener('input', function () {
            clearTimeout(videoTagDebounce);
            videoTagDebounce = setTimeout(function () {
                renderAssetTags('video-brief', 'video-asset-tags-container');
            }, 200);
        });
    }

    // ===== 负向 Prompt 折叠切换 =====
    var toggleNegBtn = document.getElementById('toggle-negative-prompt');
    if (toggleNegBtn) {
        toggleNegBtn.addEventListener('click', function () {
            var area = document.getElementById('negative-prompt-area');
            if (!area) return;
            var isHidden = area.style.display === 'none';
            area.style.display = isHidden ? 'block' : 'none';
            this.textContent = (isHidden ? '▲' : '▼') + ' 负向 Prompt（可选）';
        });
    }

    // ===== 参数面板交互 =====
    // 参考图强度滑块
    var refStrengthSlider = document.getElementById('image-gen-ref-strength');
    var refStrengthLabel = document.getElementById('ref-strength-label');
    if (refStrengthSlider && refStrengthLabel) {
        refStrengthSlider.addEventListener('input', function () {
            refStrengthLabel.textContent = this.value;
        });
    }

    // 尺寸比例 → 自动计算像素尺寸映射
    var ratioSizeMap = { '1:1': '1024x1024', '16:9': '1536x1024', '9:16': '1024x1536', '4:3': '1024x768', '3:4': '768x1024' };

    // 下载按钮
    var btnDownloadImage = document.getElementById('btn-download-image');
    if (btnDownloadImage) {
        btnDownloadImage.addEventListener('click', function () {
            var preview = document.getElementById('image-preview-main');
            var img = preview && preview.querySelector('img');
            if (img && img.src) {
                var a = document.createElement('a');
                a.href = img.src;
                a.download = 'generated-image-' + Date.now() + '.png';
                a.click();
            } else {
                showToast('暂无图片可下载', 'error');
            }
        });
    }

    // 局部重绘按钮 — 显示重绘输入区
    var btnInpaint = document.getElementById('btn-inpaint');
    var inpaintCard = document.getElementById('inpaint-input-card');
    if (btnInpaint && inpaintCard) {
        btnInpaint.addEventListener('click', function () {
            var preview = document.getElementById('image-preview-main');
            var currentJobId = preview && preview.getAttribute('data-current-job-id');
            if (!currentJobId) {
                showToast('请先生成或选择一张图片再进行局部重绘', 'error');
                return;
            }
            inpaintCard.style.display = 'block';
            var input = document.getElementById('inpaint-prompt-input');
            if (input) input.focus();
        });
    }

    // 取消重绘
    var btnCancelInpaint = document.getElementById('btn-cancel-inpaint');
    if (btnCancelInpaint) {
        btnCancelInpaint.addEventListener('click', function () {
            inpaintCard.style.display = 'none';
            var input = document.getElementById('inpaint-prompt-input');
            if (input) input.value = '';
        });
    }

    // 执行局部重绘
    var btnExecuteInpaint = document.getElementById('btn-execute-inpaint');
    if (btnExecuteInpaint) {
        btnExecuteInpaint.addEventListener('click', function () {
            var preview = document.getElementById('image-preview-main');
            var currentJobId = preview && preview.getAttribute('data-current-job-id');
            var promptInput = document.getElementById('inpaint-prompt-input');
            var inpaintPrompt = promptInput && promptInput.value.trim();

            if (!currentJobId) {
                showToast('未找到原始图片，请先生成图片', 'error');
                return;
            }
            if (!inpaintPrompt) {
                showToast('请输入重绘指令', 'error');
                return;
            }

            btnExecuteInpaint.disabled = true;
            btnExecuteInpaint.textContent = '重绘中...';
            showToast('正在执行局部重绘...', 'warning');

            apiClient('/image-module/generated-images/' + currentJobId + '/inpaint', {
                method: 'POST',
                body: { prompt: inpaintPrompt }
            }).then(function (result) {
                var inpaintJobId = result && result.id;
                if (!inpaintJobId) {
                    showToast('重绘请求失败');
                    btnExecuteInpaint.disabled = false;
                    btnExecuteInpaint.textContent = '执行重绘';
                    return;
                }
                // Poll for inpaint result
                var pollInpaint = function () {
                    apiClient('/image-module/jobs/' + inpaintJobId).then(function (latest) {
                        if (latest.status === 'done') {
                            showToast('局部重绘完成！');
                            btnExecuteInpaint.disabled = false;
                            btnExecuteInpaint.textContent = '执行重绘';
                            inpaintCard.style.display = 'none';
                            if (promptInput) promptInput.value = '';
                            // Update preview with inpaint result
                            if (latest.resultUrl) {
                                var src = buildImageUrl(latest.resultUrl);
                                preview.innerHTML = '<img src="' + src + '" alt="重绘结果" style="width:100%;height:100%;object-fit:cover;" onerror="this.remove()">';
                                preview.setAttribute('data-current-job-id', latest.id);
                            }
                            loadImageJobs();
                        } else if (latest.status === 'failed') {
                            showToast('重绘失败：' + (latest.errorMessage || '未知错误'), 'error');
                            btnExecuteInpaint.disabled = false;
                            btnExecuteInpaint.textContent = '执行重绘';
                        } else {
                            setTimeout(pollInpaint, 2000);
                        }
                    }).catch(function (err) {
                        showToast('查询重绘状态失败：' + err.message, 'error');
                        btnExecuteInpaint.disabled = false;
                        btnExecuteInpaint.textContent = '执行重绘';
                    });
                };
                setTimeout(pollInpaint, 2000);
            }).catch(function (err) {
                showToast('重绘失败：' + err.message, 'error');
                btnExecuteInpaint.disabled = false;
                btnExecuteInpaint.textContent = '执行重绘';
            });
        });
    }

    // ===== 11. ECharts Initialization =====
    function initPlatformChart(perfData) {
        var chartEl = document.getElementById('chart-platform-performance');
        if (!chartEl || typeof echarts === 'undefined') return;

        var existing = echarts.getInstanceByDom(chartEl);
        if (existing) existing.dispose();

        var style = getComputedStyle(document.documentElement);
        var accent = style.getPropertyValue('--accent').trim();
        var accent2 = style.getPropertyValue('--accent2').trim();
        var ink = style.getPropertyValue('--ink').trim();
        var muted = style.getPropertyValue('--muted').trim();
        var rule = style.getPropertyValue('--rule').trim();
        var bg2 = style.getPropertyValue('--bg2').trim();

        var platforms = perfData.map(function (p) { return p.platform; });
        var viewsData = perfData.map(function (p) { return p.views; });
        var likesData = perfData.map(function (p) { return p.likes; });
        var favoritesData = perfData.map(function (p) { return p.favorites; });

        var chart = echarts.init(chartEl, null, { renderer: 'svg' });
        chart.setOption({
            tooltip: {
                trigger: 'axis',
                axisPointer: { type: 'shadow' },
                appendToBody: true,
                backgroundColor: bg2,
                borderColor: rule,
                textStyle: { color: ink, fontSize: 12 }
            },
            legend: {
                top: 0,
                textStyle: { color: muted, fontSize: 11 },
                itemWidth: 12,
                itemHeight: 8
            },
            grid: { top: 40, right: 20, bottom: 30, left: 60 },
            xAxis: {
                type: 'category',
                data: platforms,
                axisLine: { lineStyle: { color: rule } },
                axisLabel: { color: ink, fontSize: 11 },
                axisTick: { show: false }
            },
            yAxis: {
                type: 'value',
                axisLine: { show: false },
                axisLabel: { color: muted, fontSize: 10, formatter: function (v) { return v >= 1000 ? (v / 1000).toFixed(0) + 'K' : v; } },
                splitLine: { lineStyle: { color: rule, type: 'dashed' } },
                axisTick: { show: false }
            },
            series: [
                { name: '阅读/播放', type: 'bar', data: viewsData, itemStyle: { color: accent, borderRadius: [4, 4, 0, 0] }, barWidth: '15%' },
                { name: '点赞', type: 'bar', data: likesData, itemStyle: { color: accent2, borderRadius: [4, 4, 0, 0] }, barWidth: '15%' },
                { name: '收藏', type: 'bar', data: favoritesData, itemStyle: { color: muted, borderRadius: [4, 4, 0, 0] }, barWidth: '15%' }
            ],
            animation: false
        });
        chartInstances = chartInstances.filter(function (c) { return c.getDom() !== chartEl; });
        chartInstances.push(chart);
        window.addEventListener('resize', function () { chart.resize(); });
    }

    function initContentRadarChart(dimData) {
        var chartEl = document.getElementById('chart-content-radar');
        if (!chartEl || typeof echarts === 'undefined') return;

        var existing = echarts.getInstanceByDom(chartEl);
        if (existing) existing.dispose();

        var style = getComputedStyle(document.documentElement);
        var accent = style.getPropertyValue('--accent').trim();
        var accent2 = style.getPropertyValue('--accent2').trim();
        var ink = style.getPropertyValue('--ink').trim();
        var muted = style.getPropertyValue('--muted').trim();
        var rule = style.getPropertyValue('--rule').trim();
        var bg2 = style.getPropertyValue('--bg2').trim();

        var indicators = dimData.dimensions.map(function (d) { return { name: d, max: 10 }; });

        var chart = echarts.init(chartEl, null, { renderer: 'svg' });
        chart.setOption({
            tooltip: {
                trigger: 'item',
                appendToBody: true,
                backgroundColor: bg2,
                borderColor: rule,
                textStyle: { color: ink, fontSize: 12 }
            },
            legend: {
                top: 0,
                textStyle: { color: muted, fontSize: 11 },
                itemWidth: 12,
                itemHeight: 8
            },
            radar: {
                indicator: indicators,
                shape: 'polygon',
                splitNumber: 5,
                axisName: { color: ink, fontSize: 11, fontWeight: 600 },
                splitLine: { lineStyle: { color: rule } },
                splitArea: { areaStyle: { color: [bg2, 'transparent'] } },
                axisLine: { lineStyle: { color: rule } }
            },
            series: [{
                name: '内容评分',
                type: 'radar',
                data: [
                    { value: dimData.highScore, name: '高分内容（>8分）', itemStyle: { color: accent }, lineStyle: { color: accent, width: 2 }, areaStyle: { color: accent + '33' } },
                    { value: dimData.lowScore, name: '低分内容（<7分）', itemStyle: { color: accent2 }, lineStyle: { color: accent2, width: 2 }, areaStyle: { color: accent2 + '33' } }
                ]
            }],
            animation: false
        });
        chartInstances = chartInstances.filter(function (c) { return c.getDom() !== chartEl; });
        chartInstances.push(chart);
        window.addEventListener('resize', function () { chart.resize(); });
    }

    // ===== 12. Modal Management =====
    function openModal(modalId) {
        var modal = document.getElementById(modalId);
        if (modal) modal.classList.add('show');
    }

    function closeModal(modalId) {
        var modal = document.getElementById(modalId);
        if (modal) modal.classList.remove('show');
    }

    // Bind all modal close buttons (data-modal attribute)
    document.querySelectorAll('[data-modal]').forEach(function (btn) {
        btn.addEventListener('click', function () {
            closeModal(btn.getAttribute('data-modal'));
        });
    });

    // Click outside modal content to close
    document.querySelectorAll('.modal-overlay').forEach(function (overlay) {
        overlay.addEventListener('click', function (e) {
            if (e.target === overlay) {
                overlay.classList.remove('show');
            }
        });
    });

    // ===== 13. Platform Multi-Select =====
    var platformKeyToName = {
        'wechat': '微信公众号',
        'channels': '视频号',
        'douyin': '抖音',
        'xhs': '小红书',
        'zhihu': '知乎',
        'weibo': '新浪微博',
        'bilibili': 'B站',
        'kuaishou': '快手'
    };

    function updateStrategySummary() {
        var summary = document.getElementById('strategy-selected-summary');
        var emptyHint = document.getElementById('strategy-empty-hint');
        if (!summary) return;

        var selectedCards = document.querySelectorAll('#strategy-platform-grid .platform-card.selected');
        var platforms = [];
        selectedCards.forEach(function (card) {
            var name = card.getAttribute('data-platform-name');
            var priorityEl = card.querySelector('.priority-option.selected');
            var priority = priorityEl ? priorityEl.getAttribute('data-priority') : 'mid';
            var priorityLabel = { 'high': '高', 'mid': '中', 'low': '低' }[priority] || '中';
            platforms.push({ name: name, priority: priority, priorityLabel: priorityLabel });
        });

        if (platforms.length === 0) {
            if (emptyHint) emptyHint.style.display = '';
            // Remove all badges except empty hint
            var badges = summary.querySelectorAll('.badge:not(#strategy-empty-hint)');
            badges.forEach(function (b) { b.remove(); });
        } else {
            if (emptyHint) emptyHint.style.display = 'none';
            // Remove old badges
            var oldBadges = summary.querySelectorAll('.badge:not(#strategy-empty-hint)');
            oldBadges.forEach(function (b) { b.remove(); });
            // Add new badges
            platforms.forEach(function (p) {
                var badge = document.createElement('span');
                var badgeClass = { 'high': 'badge-orange', 'mid': 'badge-blue', 'low': 'badge-muted' }[p.priority] || 'badge-blue';
                badge.className = 'badge ' + badgeClass;
                badge.textContent = p.name + '（' + p.priorityLabel + '）';
                summary.appendChild(badge);
            });
        }
    }

    document.querySelectorAll('.platform-select-btn').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
            e.stopPropagation();
            var card = btn.closest('.platform-card');
            if (card) {
                card.classList.toggle('selected');
                var label = btn.querySelector('.btn-label');
                if (label) {
                    label.textContent = card.classList.contains('selected') ? '已选定' : '选择此平台';
                }
                updateStrategySummary();
            }
        });
    });

    // ===== 14. Strategy Save / Reset =====
    var btnResetStrategy = document.getElementById('btn-reset-strategy');
    if (btnResetStrategy) {
        btnResetStrategy.addEventListener('click', function () {
            document.querySelectorAll('#strategy-platform-grid .platform-card.selected').forEach(function (card) {
                card.classList.remove('selected');
                var label = card.querySelector('.btn-label');
                if (label) label.textContent = '选择此平台';
            });
            updateStrategySummary();
            showToast('已重置所有平台选择');
        });
    }

    var btnSaveStrategy = document.getElementById('btn-save-strategy');
    if (btnSaveStrategy) {
        btnSaveStrategy.addEventListener('click', function () {
            var selectedCards = document.querySelectorAll('#strategy-platform-grid .platform-card.selected');
            if (selectedCards.length === 0) {
                showToast('请至少选择一个平台', 'error');
                return;
            }

            var strategies = [];
            selectedCards.forEach(function (card) {
                var name = card.getAttribute('data-platform-name');
                var priorityEl = card.querySelector('.priority-option.selected');
                var priority = priorityEl ? priorityEl.getAttribute('data-priority') : 'mid';
                strategies.push({ platform: name, priority: priority });
            });

            // Get the first project (for prototype, we use the first project)
            apiClient('/projects').then(function (projects) {
                if (projects.length === 0) {
                    throw new Error('暂无项目，请先新建项目');
                }
                var projectId = projects[0].id;
                return apiClient('/projects/' + projectId, {
                    method: 'PATCH',
                    body: { strategies: strategies }
                });
            }).then(function () {
                showToast('策略设定已保存！已选定 ' + strategies.length + ' 个平台');
            }).catch(function (err) {
                showToast('保存失败：' + err.message, 'error');
            });
        });
    }

    // ===== 15. New Project Form =====
    var btnNewProject = document.getElementById('btn-new-project');
    if (btnNewProject) {
        btnNewProject.addEventListener('click', function () {
            // Clear form fields
            var nameInput = document.getElementById('new-project-name');
            var descInput = document.getElementById('new-project-desc');
            if (nameInput) nameInput.value = '';
            if (descInput) descInput.value = '';
            openModal('modal-new-project');
        });
    }

    var btnConfirmNewProject = document.getElementById('btn-confirm-new-project');
    if (btnConfirmNewProject) {
        btnConfirmNewProject.addEventListener('click', function () {
            var nameInput = document.getElementById('new-project-name');
            var name = nameInput ? nameInput.value.trim() : '';
            if (!name) {
                showToast('请输入项目名称', 'error');
                return;
            }

            apiClient('/projects', {
                method: 'POST',
                body: { name: name, strategies: [] }
            }).then(function (project) {
                closeModal('modal-new-project');
                showToast('项目「' + name + '」创建成功！');
                // Reload dashboard to reflect new project
                loadDashboard();
                // Switch to strategy view to configure platforms
                setTimeout(function () { switchView('strategy'); }, 500);
            }).catch(function (err) {
                showToast('创建失败：' + err.message, 'error');
            });
        });
    }

    // ===== 16. Add Viral Sample Form =====
    // 爆款样本链接获取
    var btnFetchViralUrl = document.getElementById('btn-fetch-viral-url');
    if (btnFetchViralUrl) {
        btnFetchViralUrl.addEventListener('click', function () {
            var urlInput = document.getElementById('viral-url');
            var url = urlInput ? urlInput.value.trim() : '';
            if (!url) { showToast('请先粘贴爆款内容链接', 'error'); return; }
            btnFetchViralUrl.disabled = true;
            btnFetchViralUrl.textContent = '获取中...';
            showToast('正在通过AI分析链接，提取样本信息...', 'warning');
            apiClient('/viral-samples/fetch-from-url', {
                method: 'POST',
                body: { url: url }
            }).then(function (result) {
                showToast(result.message);
                if (urlInput) urlInput.value = '';
                loadViralSamples();
            }).catch(function (err) {
                showToast('获取失败：' + err.message, 'error');
            }).finally(function () {
                btnFetchViralUrl.disabled = false;
                btnFetchViralUrl.textContent = 'AI 获取';
            });
        });
    }

    var btnAddViral = document.getElementById('btn-add-viral');
    if (btnAddViral) {
        btnAddViral.addEventListener('click', function () {
            // Clear form fields
            ['viral-title', 'viral-excerpt', 'viral-source-url', 'viral-tags'].forEach(function (id) {
                var el = document.getElementById(id);
                if (el) el.value = '';
            });
            ['viral-views', 'viral-likes', 'viral-comments', 'viral-shares', 'viral-favorites'].forEach(function (id) {
                var el = document.getElementById(id);
                if (el) el.value = '0';
            });
            openModal('modal-add-viral');
        });
    }

    var btnConfirmAddViral = document.getElementById('btn-confirm-add-viral');
    if (btnConfirmAddViral) {
        btnConfirmAddViral.addEventListener('click', function () {
            var title = document.getElementById('viral-title');
            var titleVal = title ? title.value.trim() : '';
            if (!titleVal) {
                showToast('请输入标题/选题', 'error');
                return;
            }

            var sourceUrlEl = document.getElementById('viral-source-url');
            var sourceUrlVal = sourceUrlEl ? sourceUrlEl.value.trim() : '';
            if (!sourceUrlVal) {
                showToast('请输入来源链接', 'error');
                return;
            }

            var sample = {
                platform: document.getElementById('viral-platform').value,
                type: document.getElementById('viral-type').value,
                title: titleVal,
                excerpt: document.getElementById('viral-excerpt').value.trim(),
                sourceUrl: sourceUrlVal,
                views: parseInt(document.getElementById('viral-views').value) || 0,
                likes: parseInt(document.getElementById('viral-likes').value) || 0,
                comments: parseInt(document.getElementById('viral-comments').value) || 0,
                shares: parseInt(document.getElementById('viral-shares').value) || 0,
                favorites: parseInt(document.getElementById('viral-favorites').value) || 0,
                tags: document.getElementById('viral-tags').value
                    ? document.getElementById('viral-tags').value.split(',').map(function (t) { return t.trim(); }).filter(Boolean)
                    : []
            };

            apiClient('/viral-samples', {
                method: 'POST',
                body: sample
            }).then(function () {
                closeModal('modal-add-viral');
                showToast('爆款样本「' + titleVal + '」新增成功！');
                loadViralSamples();
            }).catch(function (err) {
                showToast('新增失败：' + err.message, 'error');
            });
        });
    }

    // ===== 17. Import Viral Samples =====
    var btnImportViral = document.getElementById('btn-import-viral');
    if (btnImportViral) {
        btnImportViral.addEventListener('click', function () {
            // Clear form fields
            var jsonTextarea = document.getElementById('import-viral-json');
            var crawlerKeywords = document.getElementById('crawler-keywords');
            if (jsonTextarea) jsonTextarea.value = '';
            if (crawlerKeywords) crawlerKeywords.value = '';
            // Reset to JSON tab
            var jsonTab = document.querySelector('[data-import-tab="json"]');
            var crawlerTab = document.querySelector('[data-import-tab="crawler"]');
            if (jsonTab) jsonTab.classList.add('active');
            if (crawlerTab) crawlerTab.classList.remove('active');
            showImportPanel('json');
            openModal('modal-import-viral');
        });
    }

    // Import modal tab switching
    function showImportPanel(tabName) {
        document.querySelectorAll('[data-import-panel]').forEach(function (panel) {
            panel.style.display = panel.getAttribute('data-import-panel') === tabName ? '' : 'none';
        });
    }

    document.querySelectorAll('[data-import-tab]').forEach(function (tab) {
        tab.addEventListener('click', function () {
            var tabName = tab.getAttribute('data-import-tab');
            // Update active states
            document.querySelectorAll('[data-import-tab]').forEach(function (t) { t.classList.remove('active'); });
            tab.classList.add('active');
            showImportPanel(tabName);
        });
    });

    var btnConfirmImportViral = document.getElementById('btn-confirm-import-viral');
    if (btnConfirmImportViral) {
        btnConfirmImportViral.addEventListener('click', function () {
            var activeTab = document.querySelector('[data-import-tab="active"]');
            var activeTabName = 'json';
            var jsonTab = document.querySelector('[data-import-tab="json"]');
            if (jsonTab && jsonTab.classList.contains('active')) {
                activeTabName = 'json';
            } else {
                activeTabName = 'crawler';
            }

            if (activeTabName === 'json') {
                // JSON import
                var jsonTextarea = document.getElementById('import-viral-json');
                var jsonText = jsonTextarea ? jsonTextarea.value.trim() : '';
                if (!jsonText) {
                    showToast('请粘贴 JSON 数据', 'error');
                    return;
                }

                var samples;
                try {
                    samples = JSON.parse(jsonText);
                } catch (e) {
                    showToast('JSON 格式错误，请检查语法', 'error');
                    return;
                }

                if (!Array.isArray(samples)) {
                    samples = [samples];
                }

                apiClient('/viral-samples/import', {
                    method: 'POST',
                    body: samples
                }).then(function (result) {
                    closeModal('modal-import-viral');
                    showToast(result.message || '导入成功！');
                    loadViralSamples();
                }).catch(function (err) {
                    showToast('导入失败：' + err.message, 'error');
                });
            } else {
                // Crawler import
                var platformEl = document.getElementById('crawler-platform');
                var keywordsEl = document.getElementById('crawler-keywords');
                var platformVal = platformEl ? platformEl.value : '';
                var keywordsVal = keywordsEl ? keywordsEl.value.trim() : '';

                if (!keywordsVal) {
                    showToast('请输入关键词', 'error');
                    return;
                }

                apiClient('/viral-samples/crawler-agent', {
                    method: 'POST',
                    body: { platform: platformVal, keywords: keywordsVal }
                }).then(function (result) {
                    closeModal('modal-import-viral');
                    showToast('爬虫任务已启动！平台：' + result.platform + '，关键词：' + result.keywords + '，预计耗时：' + result.estimatedTime);
                }).catch(function (err) {
                    showToast('启动爬虫失败：' + err.message, 'error');
                });
            }
        });
    }

    // ===== 18. Other Button Bindings =====

    // Topbar export button
    var btnExport = document.getElementById('btn-export');
    if (btnExport) {
        btnExport.addEventListener('click', function () {
            apiClient('/projects').then(function (projects) {
                if (projects.length === 0) {
                    showToast('暂无项目可导出', 'error');
                    return;
                }
                var projectId = projects[0].id;
                window.open(API_BASE + '/projects/' + projectId + '/export?format=markdown', '_blank');
                showToast('正在导出项目内容...');
            }).catch(function (err) {
                showToast('导出失败：' + err.message, 'error');
            });
        });
    }

    // Content matrix: export markdown
    var btnExportMarkdown = document.getElementById('btn-export-markdown');
    if (btnExportMarkdown) {
        btnExportMarkdown.addEventListener('click', function () {
            apiClient('/projects').then(function (projects) {
                if (projects.length === 0) {
                    showToast('暂无项目可导出', 'error');
                    return;
                }
                var projectId = projects[0].id;
                window.open(API_BASE + '/projects/' + projectId + '/export?format=markdown', '_blank');
                showToast('正在导出 Markdown 文件...');
            }).catch(function (err) {
                showToast('导出失败：' + err.message, 'error');
            });
        });
    }

    // Content matrix: export Word
    var btnExportWord = document.getElementById('btn-export-word');
    if (btnExportWord) {
        btnExportWord.addEventListener('click', function () {
            apiClient('/projects').then(function (projects) {
                if (projects.length === 0) {
                    showToast('暂无项目可导出', 'error');
                    return;
                }
                var projectId = projects[0].id;
                window.open(API_BASE + '/projects/' + projectId + '/export?format=docx', '_blank');
                showToast('正在导出 Word 文件...');
            }).catch(function (err) {
                showToast('导出失败：' + err.message, 'error');
            });
        });
    }

    // Generate new content
    var genContentBtn = document.getElementById('btn-generate-content');
    if (genContentBtn) {
        genContentBtn.addEventListener('click', function () {
            showToast('正在生成内容矩阵...', 'warning');
            apiClient('/projects').then(function (projects) {
                if (projects.length === 0) throw new Error('暂无项目');
                return apiClient('/projects/' + projects[0].id + '/generate', { method: 'POST' });
            }).then(function () {
                showToast('内容矩阵生成成功！');
                loadContentMatrix();
            }).catch(function (err) {
                showToast('生成失败：' + err.message, 'error');
            });
        });
    }

    // Record performance data - open modal
    // AI 从链接自动获取效果数据
    var btnFetchFromUrl = document.getElementById('btn-fetch-from-url');
    if (btnFetchFromUrl) {
        btnFetchFromUrl.addEventListener('click', function () {
            var urlInput = document.getElementById('perf-url');
            var url = urlInput ? urlInput.value.trim() : '';
            if (!url) {
                showToast('请先粘贴内容链接', 'error');
                return;
            }
            btnFetchFromUrl.disabled = true;
            btnFetchFromUrl.textContent = '分析中...';
            showToast('正在通过AI分析链接，请稍候...', 'warning');

            apiClient('/performance-records/fetch-from-url', {
                method: 'POST',
                body: { url: url }
            }).then(function (result) {
                showToast(result.message || '分析完成，已自动填充');
                // 自动填充表单
                var data = result.data || {};
                if (data.platform && document.getElementById('perf-platform')) {
                    var sel = document.getElementById('perf-platform');
                    for (var i = 0; i < sel.options.length; i++) {
                        if (sel.options[i].value === data.platform) {
                            sel.selectedIndex = i;
                            break;
                        }
                    }
                }
                if (data.title && document.getElementById('perf-title')) document.getElementById('perf-title').value = data.title;
                if (document.getElementById('perf-views')) document.getElementById('perf-views').value = data.views || 0;
                if (document.getElementById('perf-likes')) document.getElementById('perf-likes').value = data.likes || 0;
                if (document.getElementById('perf-comments')) document.getElementById('perf-comments').value = data.comments || 0;
                if (document.getElementById('perf-shares')) document.getElementById('perf-shares').value = data.shares || 0;
                if (document.getElementById('perf-favorites')) document.getElementById('perf-favorites').value = data.favorites || 0;
                if (document.getElementById('perf-conversion')) document.getElementById('perf-conversion').value = data.conversion || 0;
                if (document.getElementById('perf-completion-rate')) document.getElementById('perf-completion-rate').value = data.completionRate || 0;
                if (document.getElementById('perf-score')) document.getElementById('perf-score').value = data.score || 0;
                if (data.notes && document.getElementById('perf-notes')) {
                    document.getElementById('perf-notes').value = data.notes + (data.sourceUrl ? '\n来源链接：' + data.sourceUrl : '');
                }
            }).catch(function (err) {
                showToast('AI分析失败：' + err.message, 'error');
            }).finally(function () {
                btnFetchFromUrl.disabled = false;
                btnFetchFromUrl.textContent = 'AI 获取';
            });
        });
    }

    var btnRecordPerformance = document.getElementById('btn-record-performance');
    if (btnRecordPerformance) {
        btnRecordPerformance.addEventListener('click', function () {
            // Clear form fields
            ['perf-title', 'perf-notes', 'perf-url'].forEach(function (id) {
                var el = document.getElementById(id);
                if (el) el.value = '';
            });
            ['perf-views', 'perf-likes', 'perf-comments', 'perf-shares', 'perf-favorites', 'perf-conversion', 'perf-completion-rate', 'perf-score'].forEach(function (id) {
                var el = document.getElementById(id);
                if (el) el.value = '0';
            });
            openModal('modal-record-performance');
        });
    }

    // Confirm record performance data
    var btnConfirmRecordPerformance = document.getElementById('btn-confirm-record-performance');
    if (btnConfirmRecordPerformance) {
        btnConfirmRecordPerformance.addEventListener('click', function () {
            var titleEl = document.getElementById('perf-title');
            var titleVal = titleEl ? titleEl.value.trim() : '';
            if (!titleVal) {
                showToast('请输入内容标题', 'error');
                return;
            }

            var record = {
                contentId: 'manual-entry',
                platform: document.getElementById('perf-platform').value,
                title: titleVal,
                views: parseInt(document.getElementById('perf-views').value) || 0,
                likes: parseInt(document.getElementById('perf-likes').value) || 0,
                comments: parseInt(document.getElementById('perf-comments').value) || 0,
                shares: parseInt(document.getElementById('perf-shares').value) || 0,
                favorites: parseInt(document.getElementById('perf-favorites').value) || 0,
                conversion: parseFloat(document.getElementById('perf-conversion').value) || 0,
                completionRate: parseFloat(document.getElementById('perf-completion-rate').value) || 0,
                score: parseFloat(document.getElementById('perf-score').value) || 0,
                notes: document.getElementById('perf-notes').value.trim()
            };

            apiClient('/performance-records', {
                method: 'POST',
                body: record
            }).then(function () {
                closeModal('modal-record-performance');
                showToast('效果数据「' + titleVal + '」录入成功！');
                loadPerformance();
            }).catch(function (err) {
                showToast('录入失败：' + err.message, 'error');
            });
        });
    }

    // Generate image
    var genImageBtn = document.getElementById('btn-generate-image');
    if (genImageBtn) {
        genImageBtn.addEventListener('click', function () {
            var promptTextarea = document.getElementById('image-gen-prompt');
            if (!promptTextarea || !promptTextarea.value.trim()) {
                showToast('请输入提示词', 'error');
                return;
            }
            var ratioSelect = document.getElementById('image-gen-ratio-new');
            var ratio = ratioSelect ? ratioSelect.value : '16:9';
            var size = ratioSizeMap[ratio] || '1024x1024';
            var negativePrompt = document.getElementById('image-gen-negative-prompt');

            genImageBtn.disabled = true;
            genImageBtn.textContent = '生成中...';
            showToast(selectedRefImageIds.length > 0 ? '正在生成图片（含参考图融合）...' : '正在生成图片...', 'warning');

            apiClient('/image-module/generated-content/mock-content/jobs', {
                method: 'POST',
                body: {
                    prompt: promptTextarea.value,
                    size: size,
                    negativePrompt: negativePrompt ? negativePrompt.value : '',
                    referenceImageIds: selectedRefImageIds
                }
            }).then(function (job) {
                var jobId = job && job.id;
                if (!jobId) {
                    showToast('图片生成已提交');
                    genImageBtn.disabled = false;
                    genImageBtn.textContent = '生成图片';
                    loadImageJobs();
                    return;
                }
                // Poll GET /image-module/jobs/:id every 2s until status is done or failed
                var pollImageJob = function () {
                    apiClient('/image-module/jobs/' + jobId).then(function (latest) {
                        var status = latest.status;
                        if (status === 'done') {
                            showToast('图片生成成功！');
                            genImageBtn.disabled = false;
                            genImageBtn.textContent = '生成图片';
                            // Update preview area with the generated image
                            var preview = document.getElementById('image-preview-main');
                            if (preview && latest.resultUrl) {
                                var src = buildImageUrl(latest.resultUrl);
                                preview.innerHTML = '<img src="' + src + '" alt="生成结果" style="width:100%;height:100%;object-fit:cover;" onerror="this.remove()">';
                                preview.setAttribute('data-current-job-id', latest.id);
                            }
                            loadImageJobs();
                        } else if (status === 'failed') {
                            showToast('图片生成失败：' + (latest.errorMessage || '未知错误'), 'error');
                            genImageBtn.disabled = false;
                            genImageBtn.textContent = '生成图片';
                        } else {
                            setTimeout(pollImageJob, 2000);
                        }
                    }).catch(function (err) {
                        showToast('查询生成状态失败：' + err.message, 'error');
                        genImageBtn.disabled = false;
                        genImageBtn.textContent = '生成图片';
                    });
                };
                setTimeout(pollImageJob, 2000);
            }).catch(function (err) {
                showToast('生成失败：' + err.message, 'error');
                genImageBtn.disabled = false;
                genImageBtn.textContent = '生成图片';
            });
        });
    }

    // 大模型配置：保存
    var btnSaveLlm = document.getElementById('btn-save-llm');
    if (btnSaveLlm) {
        btnSaveLlm.addEventListener('click', function () {
            var card = btnSaveLlm.closest('.config-card');
            var inputs = card.querySelectorAll('input');
            var inputMap = {};
            inputs.forEach(function (input) {
                var label = input.closest('.form-group').querySelector('.form-label');
                if (label) inputMap[label.textContent.trim().toLowerCase()] = input;
            });
            var payload = {
                baseUrl: inputMap['base url'] ? inputMap['base url'].value : '',
                apiKey: inputMap['api key'] ? inputMap['api key'].value : '',
                textModel: inputMap['文本模型 text model'] ? inputMap['文本模型 text model'].value : '',
                visionModel: inputMap['视觉模型 vision model'] ? inputMap['视觉模型 vision model'].value : '',
                timeoutMs: inputMap['超时时间 timeout (ms)'] ? parseInt(inputMap['超时时间 timeout (ms)'].value) : 30000,
                maxTokens: inputMap['最大 token 数 max tokens'] ? parseInt(inputMap['最大 token 数 max tokens'].value) : 4096,
            };
            btnSaveLlm.disabled = true;
            btnSaveLlm.textContent = '保存中...';
            apiClient('/model-config', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            }).then(function () {
                showToast('大模型配置已保存');
            }).catch(function (err) {
                showToast('保存失败: ' + err.message, 'error');
            }).then(function () {
                btnSaveLlm.disabled = false;
                btnSaveLlm.textContent = '保存配置';
            });
        });
    }

    // 大模型配置：测试连接
    var btnTestLlm = document.getElementById('btn-test-llm');
    if (btnTestLlm) {
        btnTestLlm.addEventListener('click', function () {
            var card = btnTestLlm.closest('.config-card');
            var inputs = card.querySelectorAll('input');
            var inputMap = {};
            inputs.forEach(function (input) {
                var label = input.closest('.form-group').querySelector('.form-label');
                if (label) inputMap[label.textContent.trim().toLowerCase()] = input;
            });
            var payload = {
                baseUrl: inputMap['base url'] ? inputMap['base url'].value : '',
                apiKey: inputMap['api key'] ? inputMap['api key'].value : '',
                textModel: inputMap['文本模型 text model'] ? inputMap['文本模型 text model'].value : '',
            };
            btnTestLlm.disabled = true;
            btnTestLlm.textContent = '测试中...';
            var badge = document.getElementById('llm-status-badge');
            if (badge) { badge.className = 'badge badge-orange'; badge.textContent = '测试中...'; }
            apiClient('/model-config/test', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            }).then(function (result) {
                if (badge) {
                    badge.className = result.success ? 'badge badge-green' : 'badge';
                    badge.style = result.success ? '' : 'background:#ef4444;color:white;';
                    badge.textContent = result.success ? '已连接' : '连接失败';
                }
                showToast(result.message, result.success ? 'success' : 'error');
            }).catch(function (err) {
                if (badge) { badge.className = 'badge'; badge.style = 'background:#ef4444;color:white;'; badge.textContent = '连接失败'; }
                showToast('测试失败: ' + err.message, 'error');
            }).then(function () {
                btnTestLlm.disabled = false;
                btnTestLlm.textContent = '测试连接';
            });
        });
    }

    // 图片生成模型配置：保存
    var btnSaveImg = document.getElementById('btn-save-img');
    if (btnSaveImg) {
        btnSaveImg.addEventListener('click', function () {
            var card = btnSaveImg.closest('.config-card');
            var inputs = card.querySelectorAll('input');
            var inputMap = {};
            inputs.forEach(function (input) {
                var label = input.closest('.form-group').querySelector('.form-label');
                if (label) inputMap[label.textContent.trim().toLowerCase()] = input;
            });
            var payload = {
                provider: inputMap['provider'] ? inputMap['provider'].value : '',
                baseUrl: inputMap['base url'] ? inputMap['base url'].value : '',
                apiKey: inputMap['api key'] ? inputMap['api key'].value : '',
                model: inputMap['model name'] ? inputMap['model name'].value : '',
            };
            btnSaveImg.disabled = true;
            btnSaveImg.textContent = '保存中...';
            apiClient('/image-module-config', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            }).then(function () {
                showToast('图片生成模型配置已保存');
            }).catch(function (err) {
                showToast('保存失败: ' + err.message, 'error');
            }).then(function () {
                btnSaveImg.disabled = false;
                btnSaveImg.textContent = '保存配置';
            });
        });
    }

    // 图片生成模型配置：测试连接
    var btnTestImg = document.getElementById('btn-test-img');
    if (btnTestImg) {
        btnTestImg.addEventListener('click', function () {
            var card = btnTestImg.closest('.config-card');
            var inputs = card.querySelectorAll('input');
            var inputMap = {};
            inputs.forEach(function (input) {
                var label = input.closest('.form-group').querySelector('.form-label');
                if (label) inputMap[label.textContent.trim().toLowerCase()] = input;
            });
            var payload = {
                baseUrl: inputMap['base url'] ? inputMap['base url'].value : '',
                apiKey: inputMap['api key'] ? inputMap['api key'].value : '',
                model: inputMap['model name'] ? inputMap['model name'].value : '',
            };
            btnTestImg.disabled = true;
            btnTestImg.textContent = '测试中...';
            var badge = document.getElementById('img-model-status-badge');
            if (badge) { badge.className = 'badge badge-orange'; badge.textContent = '测试中...'; }
            apiClient('/image-module-config/test', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            }).then(function (result) {
                if (badge) {
                    badge.className = result.success ? 'badge badge-green' : 'badge';
                    badge.style = result.success ? '' : 'background:#ef4444;color:white;';
                    badge.textContent = result.success ? '已连接' : '连接失败';
                }
                showToast(result.message, result.success ? 'success' : 'error');
            }).catch(function (err) {
                if (badge) { badge.className = 'badge'; badge.style = 'background:#ef4444;color:white;'; badge.textContent = '连接失败'; }
                showToast('测试失败: ' + err.message, 'error');
            }).then(function () {
                btnTestImg.disabled = false;
                btnTestImg.textContent = '测试连接';
            });
        });
    }

    // 视频生成模型配置：保存
    var btnSaveVideo = document.getElementById('btn-save-video');
    if (btnSaveVideo) {
        btnSaveVideo.addEventListener('click', function () {
            var card = btnSaveVideo.closest('.config-card');
            var inputs = card.querySelectorAll('input[type="text"], input[type="password"], input[type="number"]');
            var inputMap = {};
            inputs.forEach(function (input) {
                var label = input.closest('.form-group').querySelector('.form-label');
                if (label) inputMap[label.textContent.trim().toLowerCase()] = input;
            });
            var resSelect = card.querySelector('select');
            var payload = {
                provider: inputMap['provider'] ? inputMap['provider'].value : '',
                baseUrl: inputMap['base url'] ? inputMap['base url'].value : '',
                apiKey: inputMap['api key'] ? inputMap['api key'].value : '',
                model: inputMap['model name'] ? inputMap['model name'].value : '',
                defaultDuration: inputMap['默认时长（秒）'] ? parseInt(inputMap['默认时长（秒）'].value) || 30 : 30,
                defaultResolution: resSelect ? resSelect.options[resSelect.selectedIndex].textContent.trim() : '1280x720',
            };
            btnSaveVideo.disabled = true;
            btnSaveVideo.textContent = '保存中...';
            apiClient('/video-module-config', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            }).then(function (result) {
                if (inputMap['api key']) inputMap['api key'].value = result.apiKey ? '***' : '';
                showToast('视频生成模型配置已保存', 'success');
            }).catch(function (err) {
                showToast('保存失败: ' + err.message, 'error');
            }).then(function () {
                btnSaveVideo.disabled = false;
                btnSaveVideo.textContent = '保存配置';
            });
        });
    }

    // 视频生成模型配置：测试连接
    var btnTestVideo = document.getElementById('btn-test-video');
    if (btnTestVideo) {
        btnTestVideo.addEventListener('click', function () {
            var card = btnTestVideo.closest('.config-card');
            var inputs = card.querySelectorAll('input');
            var inputMap = {};
            inputs.forEach(function (input) {
                var label = input.closest('.form-group').querySelector('.form-label');
                if (label) inputMap[label.textContent.trim().toLowerCase()] = input;
            });
            var payload = {
                baseUrl: inputMap['base url'] ? inputMap['base url'].value : '',
                apiKey: inputMap['api key'] ? inputMap['api key'].value : '',
                model: inputMap['model name'] ? inputMap['model name'].value : '',
            };
            btnTestVideo.disabled = true;
            btnTestVideo.textContent = '测试中...';
            var badge = document.getElementById('video-model-status-badge');
            if (badge) { badge.className = 'badge badge-orange'; badge.textContent = '测试中...'; }
            apiClient('/video-module-config/test', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            }).then(function (result) {
                if (badge) {
                    badge.className = result.success ? 'badge badge-green' : 'badge';
                    badge.style = result.success ? '' : 'background:#ef4444;color:white;';
                    badge.textContent = result.success ? '已连接' : '连接失败';
                }
                showToast(result.message, result.success ? 'success' : 'error');
            }).catch(function (err) {
                if (badge) { badge.className = 'badge'; badge.style = 'background:#ef4444;color:white;'; badge.textContent = '连接失败'; }
                showToast('测试失败: ' + err.message, 'error');
            }).then(function () {
                btnTestVideo.disabled = false;
                btnTestVideo.textContent = '测试连接';
            });
        });
    }

    // ===== 18B. Video Production View =====
    var stageIcons = { pending: '\u25CB', running: '\u25D0', done: '\u25CF', failed: '\u2715', skipped: '\u25CC' };
    var stageColors = { pending: 'var(--muted)', running: '#3b82f6', done: '#22c55e', failed: '#ef4444', skipped: '#9ca3af' };

    function loadVideoProduction() {
        // 动态加载管线选项
        apiClient('/openmontage/pipelines').then(function (pipelines) {
            var select = document.getElementById('video-pipeline');
            if (!select || !pipelines) return;
            select.innerHTML = pipelines.map(function (p) {
                var label = escapeHtml(p.name + ' — ' + (p.bestFor || ''));
                return '<option value="' + escapeHtml(p.id) + '">' + label + '</option>';
            }).join('');
            var defaultP = pipelines.find(function (p) { return p.zeroKeyCapable; });
            if (defaultP) select.value = defaultP.id;
        }).catch(function () {
            var select = document.getElementById('video-pipeline');
            if (select) select.innerHTML = '<option value="animated-explainer">动画讲解（默认）</option>';
        });

        // Load OpenMontage preflight capability status
        apiClient('/openmontage/preflight').then(function (data) {
            var el = document.getElementById('om-capability-status');
            if (!el) return;
            var zeroKeyBadge = data.zero_key_mode
                ? '<span class="badge badge-green">Zero Key 模式：已启用</span>'
                : '<span class="badge badge-orange">Zero Key 模式：未启用</span>';
            var runtimes = (data.composition_runtimes || []).map(function (r) {
                return '<span class="badge badge-muted">' + escapeHtml(r) + '</span>';
            }).join(' ');
            var capabilities = (data.capabilities || []).map(function (c) {
                return '<span class="badge badge-muted">' + escapeHtml(c) + '</span>';
            }).join(' ');
            el.innerHTML =
                '<div style="margin-bottom: 0.75rem;">' + zeroKeyBadge + '</div>' +
                '<div class="form-group"><label class="form-label">组合运行时</label><div>' + (runtimes || '<span class="muted">无</span>') + '</div></div>' +
                '<div class="form-group"><label class="form-label">能力列表</label><div>' + (capabilities || '<span class="muted">无</span>') + '</div></div>' +
                '<div class="form-row" style="grid-template-columns: repeat(2, 1fr); gap: 0.75rem;">' +
                    '<div><span class="muted">总工具数</span> <strong>' + (data.total_tools || 0) + '</strong></div>' +
                    '<div><span class="muted">可用工具数</span> <strong>' + (data.available_tools || 0) + '</strong></div>' +
                '</div>';
        }).catch(function (err) {
            var el = document.getElementById('om-capability-status');
            if (el) el.innerHTML = '<p class="muted" style="color:#ef4444;">加载能力信息失败：' + escapeHtml(err.message) + '</p>';
        });

        // Load video production job history
        apiClient('/video-production/jobs').then(function (jobs) {
            var tbody = document.getElementById('video-jobs-tbody');
            var countEl = document.getElementById('video-jobs-count');
            if (!tbody) return;
            if (!jobs || jobs.length === 0) {
                tbody.innerHTML = '<tr><td colspan="7" class="muted" style="text-align:center;">暂无生产记录</td></tr>';
                if (countEl) countEl.textContent = '0 条';
                return;
            }
            if (countEl) countEl.textContent = jobs.length + ' 条';
            tbody.innerHTML = jobs.map(function (job, i) {
                var statusBadge = '<span class="badge badge-muted">' + escapeHtml(job.status) + '</span>';
                if (job.status === 'done') statusBadge = '<span class="badge badge-green">完成</span>';
                else if (job.status === 'running') statusBadge = '<span class="badge badge-orange">进行中</span>';
                else if (job.status === 'failed') statusBadge = '<span class="badge" style="background:#ef4444;color:white;">失败</span>';
                return '<tr>' +
                    '<td>' + (i + 1) + '</td>' +
                    '<td title="' + escapeHtml(job.brief) + '">' + escapeHtml((job.brief || '').substring(0, 40)) + (job.brief && job.brief.length > 40 ? '...' : '') + '</td>' +
                    '<td>' + escapeHtml(job.pipeline || '-') + '</td>' +
                    '<td>' + (job.duration || '-') + 's</td>' +
                    '<td>' + escapeHtml(job.style || '-') + '</td>' +
                    '<td>' + statusBadge + '</td>' +
                    '<td><button class="btn btn-sm" data-video-job="' + escapeHtml(job.id) + '">查看</button></td>' +
                    '</tr>';
            }).join('');
            // Bind view buttons to inspect a job
            tbody.querySelectorAll('[data-video-job]').forEach(function (btn) {
                btn.addEventListener('click', function () {
                    var jid = btn.getAttribute('data-video-job');
                    if (jid) pollVideoJob(jid);
                });
            });
        }).catch(function () {
            var tbody = document.getElementById('video-jobs-tbody');
            if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="muted" style="text-align:center;">加载生产历史失败</td></tr>';
        });
    }

    function startVideoProduction() {
        var briefEl = document.getElementById('video-brief');
        var pipelineEl = document.getElementById('video-pipeline');
        var durationEl = document.getElementById('video-duration');
        var styleEl = document.getElementById('video-style');
        var btn = document.getElementById('btn-start-video');

        if (!briefEl || !briefEl.value.trim()) {
            showToast('请输入视频简介', 'error');
            return;
        }
        var payload = {
            brief: briefEl.value.trim(),
            pipeline: pipelineEl ? pipelineEl.value : 'standard',
            duration: durationEl ? parseInt(durationEl.value, 10) : 45,
            style: styleEl ? styleEl.value.trim() : ''
        };
        if (btn) { btn.disabled = true; btn.textContent = '生产中...'; }

        showToast('已提交视频生产任务...', 'warning');
        appendVideoLog('提交视频生产任务：' + payload.brief.substring(0, 50) + '...');
        resetVideoStages();

        apiClient('/video-production/jobs', {
            method: 'POST',
            body: payload
        }).then(function (job) {
            var jobId = job && job.id;
            if (!jobId) {
                showToast('任务已提交，但未返回任务编号', 'warning');
                if (btn) { btn.disabled = false; btn.textContent = '开始生产'; }
                return;
            }
            showToast('视频生产任务已创建 #' + escapeHtml(String(jobId)));
            appendVideoLog('任务已创建，编号 #' + escapeHtml(String(jobId)) + '，开始轮询进度...');
            if (job.stages) updateVideoStages(job.stages);
            pollVideoJob(jobId);
        }).catch(function (err) {
            showToast('视频生产提交失败：' + err.message, 'error');
            appendVideoLog('提交失败：' + err.message);
            if (btn) { btn.disabled = false; btn.textContent = '开始生产'; }
        });
    }

    function pollVideoJob(jobId) {
        var jobStatusEl = document.getElementById('video-job-status');
        var btn = document.getElementById('btn-start-video');

        apiClient('/video-production/jobs/' + encodeURIComponent(jobId)).then(function (job) {
            var status = job.status;
            if (jobStatusEl) {
                if (status === 'done') jobStatusEl.textContent = '已完成';
                else if (status === 'running') jobStatusEl.textContent = '进行中';
                else if (status === 'failed') jobStatusEl.textContent = '已失败';
                else jobStatusEl.textContent = escapeHtml(status);
            }
            if (job.stages) {
                updateVideoStages(job.stages);
                job.stages.forEach(function (stage) {
                    if (stage.message) appendVideoLog('[' + escapeHtml(stage.name) + '] ' + escapeHtml(stage.message));
                });
                renderVideoAssets(job.stages, jobId);
            }

            if (status === 'done') {
                showToast('视频生产完成！');
                appendVideoLog('视频生产完成。');
                if (btn) { btn.disabled = false; btn.textContent = '开始生产'; }
                showVideoPreview(jobId);
                loadVideoProduction();
            } else if (status === 'failed') {
                showToast('视频生产失败：' + (job.error || '未知错误'), 'error');
                appendVideoLog('生产失败：' + (job.error || '未知错误'));
                if (btn) { btn.disabled = false; btn.textContent = '开始生产'; }
            } else {
                setTimeout(function () { pollVideoJob(jobId); }, 3000);
            }
        }).catch(function (err) {
            showToast('查询视频进度失败：' + err.message, 'error');
            appendVideoLog('查询失败：' + err.message);
            if (btn) { btn.disabled = false; btn.textContent = '开始生产'; }
        });
    }

    function resetVideoStages() {
        var nodes = document.querySelectorAll('#video-stages .stage-node');
        nodes.forEach(function (node) {
            var icon = node.querySelector('div');
            if (icon) { icon.textContent = stageIcons.pending; icon.style.color = stageColors.pending; }
            node.style.opacity = '0.6';
            node.style.borderColor = 'var(--rule)';
        });
    }

    function updateVideoStages(stages) {
        var nodes = document.querySelectorAll('#video-stages .stage-node');
        stages.forEach(function (stage, idx) {
            var node = nodes[idx];
            if (!node) return;
            var icon = node.querySelector('div');
            var st = stage.status || 'pending';
            if (icon) { icon.textContent = stageIcons[st] || stageIcons.pending; icon.style.color = stageColors[st] || stageColors.pending; }
            node.style.opacity = st === 'pending' ? '0.6' : '1';
            node.style.borderColor = st === 'done' ? '#22c55e' : st === 'failed' ? '#ef4444' : st === 'running' ? '#3b82f6' : 'var(--rule)';
        });
    }

    function renderVideoAssets(stages, jobId) {
        var gallery = document.getElementById('video-assets');
        var countEl = document.getElementById('video-assets-count');
        if (!gallery) return;
        var assets = [];
        stages.forEach(function (stage) {
            if (stage.artifacts && stage.artifacts.length) {
                stage.artifacts.forEach(function (a) { assets.push(a); });
            }
        });
        if (countEl) countEl.textContent = assets.length + ' 项';
        if (assets.length === 0) {
            gallery.innerHTML = '<p class="muted">暂无素材</p>';
            return;
        }
        gallery.innerHTML = assets.map(function (a) {
            // a 是相对路径字符串，如 "assets/images/scene_000.png"
            var filename = a.split('/').pop() || a;
            var name = escapeHtml(filename);
            var isImage = /\.(png|jpg|jpeg|gif|webp|bmp)$/i.test(filename);
            if (isImage && jobId) {
                var url = API_BASE + '/video-production/assets/' + encodeURIComponent(jobId) + '/' + a.split('/').map(encodeURIComponent).join('/');
                return '<div class="image-history-item" style="overflow:hidden;" title="' + name + '">' +
                    '<img src="' + escapeHtml(url) + '" alt="' + name + '" style="width:100%;height:100%;object-fit:cover;display:block;" onerror="this.parentElement.innerHTML=\'<div style=display:flex;align-items:center;justify-content:center;font-size:0.7rem;background:var(--bg2);height:100%;>' + name + '</div>\'">' +
                    '</div>';
            }
            return '<div class="image-history-item" style="display:flex;align-items:center;justify-content:center;font-size:0.7rem;background:var(--bg2);padding:0.25rem;text-align:center;word-break:break-all;" title="' + name + '">' + name + '</div>';
        }).join('');
    }

    function showVideoPreview(jobId) {
        var preview = document.getElementById('video-preview');
        var badge = document.getElementById('video-preview-badge');
        var dlBtn = document.getElementById('btn-download-video');
        if (!preview) return;
        var videoUrl = API_BASE + '/video-production/jobs/' + encodeURIComponent(jobId) + '/video';
        preview.innerHTML = '<video controls style="width:100%;max-height:420px;background:#000;" onerror="this.parentElement.innerHTML=\'<p style=\\\'color:#ef4444;text-align:center;padding:2rem;\\\'>' + '视频加载失败，请检查文件是否存在</p>\'">' +
            '<source src="' + videoUrl + '" type="video/mp4">您的浏览器不支持视频播放。</video>';
        if (badge) badge.textContent = '已就绪';
        if (dlBtn) {
            dlBtn.disabled = false;
            dlBtn.onclick = function () { window.open(videoUrl, '_blank'); };
        }
    }

    function appendVideoLog(msg) {
        var log = document.getElementById('video-log');
        if (!log) return;
        var code = log.querySelector('code');
        var time = new Date().toLocaleTimeString();
        var line = '[' + time + '] ' + escapeHtml(msg);
        if (code) {
            code.innerHTML += '\n' + line;
        } else {
            log.innerHTML = '<code>' + line + '</code>';
        }
        log.scrollTop = log.scrollHeight;
    }

    // Bind video production controls
    var startVideoBtn = document.getElementById('btn-start-video');
    if (startVideoBtn) {
        startVideoBtn.addEventListener('click', startVideoProduction);
    }
    var videoDurationInput = document.getElementById('video-duration');
    var videoDurationLabel = document.getElementById('video-duration-label');
    if (videoDurationInput && videoDurationLabel) {
        videoDurationInput.addEventListener('input', function () {
            videoDurationLabel.textContent = videoDurationInput.value;
        });
    }
    var resetVideoBtn = document.getElementById('btn-reset-video');
    if (resetVideoBtn) {
        resetVideoBtn.addEventListener('click', function () {
            var briefEl = document.getElementById('video-brief');
            var styleEl = document.getElementById('video-style');
            if (briefEl) briefEl.value = '';
            if (styleEl) styleEl.value = '';
            resetVideoStages();
            var log = document.getElementById('video-log');
            if (log) log.innerHTML = '<code>等待开始视频生产...</code>';
            var preview = document.getElementById('video-preview');
            if (preview) preview.innerHTML = '<span>视频预览区</span>';
            var gallery = document.getElementById('video-assets');
            if (gallery) gallery.innerHTML = '<p class="muted">暂无素材</p>';
            showToast('已重置视频生产表单');
        });
    }
    var reproduceVideoBtn = document.getElementById('btn-reproduce-video');
    if (reproduceVideoBtn) {
        reproduceVideoBtn.addEventListener('click', startVideoProduction);
    }

    // ===== 19. Asset Library =====
    var assetCurrentCategory = 'all';
    var assetSearchQuery = '';
    var assetEditingId = null;

    function loadAssetLibrary() {
        var params = [];
        if (assetCurrentCategory !== 'all') params.push('category=' + assetCurrentCategory);
        if (assetSearchQuery) params.push('search=' + encodeURIComponent(assetSearchQuery));
        apiClient('/asset-library' + (params.length ? '?' + params.join('&') : '')).then(function (items) {
            renderAssetGrid(items);
        }).catch(function (err) {
            console.error('加载素材库失败:', err);
        });
    }

    function renderAssetGrid(items) {
        var grid = document.getElementById('asset-grid');
        if (!grid) return;
        if (!items || items.length === 0) {
            grid.innerHTML = '<div style="grid-column:span 4;text-align:center;color:var(--muted);padding:3rem;">暂无素材，点击「+ 新增素材」添加</div>';
            return;
        }
        var categoryLabels = { product: '产品', character: '人物', scene: '场景', style: '风格' };
        var categoryColors = { product: '#4CAF50', character: '#2196F3', scene: '#FF9800', style: '#9C27B0' };
        grid.innerHTML = items.map(function (a) {
            var imgHtml = a.imageUrl ? '<img src="' + escapeHtml(a.imageUrl) + '" style="width:100%;height:140px;object-fit:cover;border-radius:8px 8px 0 0;">' : '<div style="width:100%;height:140px;background:var(--bg-tertiary);display:flex;align-items:center;justify-content:center;border-radius:8px 8px 0 0;font-size:2rem;color:var(--muted);">' + (a.category === 'style' ? '&#127912;' : '&#128444;') + '</div>';
            return '<div class="card" style="padding:0;overflow:hidden;cursor:default;">' +
                imgHtml +
                '<div style="padding:0.5rem;">' +
                '<div style="display:flex;align-items:center;gap:0.3rem;margin-bottom:0.25rem;">' +
                '<span style="background:' + (categoryColors[a.category] || '#666') + ';color:#fff;font-size:10px;padding:1px 6px;border-radius:3px;">' + (categoryLabels[a.category] || a.category) + '</span>' +
                '<strong style="font-size:13px;">' + escapeHtml(a.name) + '</strong>' +
                '</div>' +
                '<p style="font-size:11px;color:var(--muted);margin:0 0 0.25rem 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escapeHtml((a.description || '').substring(0, 60)) + '</p>' +
                '<div style="display:flex;gap:0.25rem;flex-wrap:wrap;">' +
                (a.keywords || []).slice(0, 3).map(function (k) { return '<span style="font-size:10px;background:var(--bg-tertiary);padding:1px 4px;border-radius:2px;">' + escapeHtml(k) + '</span>'; }).join('') +
                '</div>' +
                '<div style="display:flex;gap:0.25rem;margin-top:0.35rem;">' +
                '<button class="btn btn-sm" data-copy-asset="@' + escapeHtml(a.name) + '" style="font-size:10px;padding:1px 6px;">复制@引用</button>' +
                '<button class="btn btn-sm" data-edit-asset="' + escapeHtml(a.id) + '" style="font-size:10px;padding:1px 6px;">编辑</button>' +
                '<button class="btn btn-sm" data-delete-asset="' + escapeHtml(a.id) + '" style="font-size:10px;padding:1px 6px;color:var(--danger);">删除</button>' +
                '</div>' +
                '</div></div>';
        }).join('');
        // 绑定按钮事件
        grid.querySelectorAll('[data-copy-asset]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var text = this.getAttribute('data-copy-asset');
                navigator.clipboard.writeText(text).then(function () { showToast('已复制：' + text); });
            });
        });
        grid.querySelectorAll('[data-edit-asset]').forEach(function (btn) {
            btn.addEventListener('click', function () { openAssetForm(this.getAttribute('data-edit-asset')); });
        });
        grid.querySelectorAll('[data-delete-asset]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                if (confirm('确定删除此素材？')) {
                    apiClient('/asset-library/' + this.getAttribute('data-delete-asset'), { method: 'DELETE' })
                        .then(function () { showToast('素材已删除'); loadAssetLibrary(); })
                        .catch(function (e) { showToast('删除失败', 'error'); });
                }
            });
        });
    }

    function openAssetForm(id) {
        apiClient('/asset-library').then(function (items) {
            var item = items.find(function (a) { return a.id === id; });
            if (!item) return;
            assetEditingId = id;
            document.getElementById('asset-form-title').textContent = '编辑素材';
            document.getElementById('asset-category').value = item.category;
            document.getElementById('asset-name').value = item.name;
            document.getElementById('asset-description').value = item.description || '';
            document.getElementById('asset-keywords').value = (item.keywords || []).join(', ');
            setAssetImageUrl(item.imageUrl || '');
            document.getElementById('modal-asset-form').style.display = 'flex';
        });
    }

    function renderAssetImagePreview(url) {
        var preview = document.getElementById('asset-image-preview');
        if (!preview) return;
        if (!url) {
            preview.style.display = 'none';
            preview.innerHTML = '';
            return;
        }
        preview.style.display = 'block';
        preview.innerHTML = '<img src="' + escapeHtml(url) + '" alt="素材预览" style="width:100%;max-height:180px;object-fit:contain;border:1px solid var(--border);border-radius:8px;background:var(--bg-tertiary);">';
    }

    function setAssetImageUrl(url) {
        var input = document.getElementById('asset-image-url');
        if (input) input.value = url || '';
        renderAssetImagePreview(url || '');
    }

    function uploadAssetImageFile(file, options) {
        if (!file) return Promise.resolve(null);
        if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
            showToast('仅支持 JPG、PNG、WebP 图片', 'error');
            return Promise.resolve(null);
        }
        var formData = new FormData();
        formData.append('image', file);
        showToast('正在上传素材图片...', 'warning');
        return fetch(API_BASE + '/asset-library/upload-image', { method: 'POST', body: formData })
            .then(function (r) {
                return r.json().then(function (data) {
                    if (!r.ok) throw new Error(data.message || data.error || '上传失败');
                    return data;
                });
            })
            .then(function (data) {
                if (data && data.id) {
                    assetEditingId = data.id;
                    document.getElementById('asset-form-title').textContent = '确认素材信息';
                    if (!document.getElementById('asset-name').value.trim()) {
                        document.getElementById('asset-name').value = (data.originalName || file.name || '').replace(/\.[^.]+$/, '') || '未命名素材';
                    }
                    setAssetImageUrl(data.url || '');
                    showToast('素材图片已上传');
                    if (options && options.autoDescribe) {
                        return fetch(API_BASE + '/asset-library/' + data.id + '/auto-describe', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ imageUrl: data.url })
                        })
                        .then(function (r) { return r.json(); })
                        .then(function (desc) {
                            openAssetFormForReview(data.id, Object.assign({}, desc || {}, { imageUrl: data.url }));
                            return data;
                        })
                        .catch(function () {
                            showToast('AI 分析失败，可手动编辑', 'error');
                            return data;
                        });
                    }
                }
                return data;
            })
            .catch(function (err) {
                showToast('上传失败：' + err.message, 'error');
                return null;
            });
    }

    // 素材库 Tab 切换
    document.getElementById('asset-tabs')?.addEventListener('click', function (e) {
        var tab = e.target.closest('.tab');
        if (!tab) return;
        this.querySelectorAll('.tab').forEach(function (t) { t.classList.remove('active'); });
        tab.classList.add('active');
        assetCurrentCategory = tab.getAttribute('data-category') || 'all';
        loadAssetLibrary();
    });

    // 素材搜索（300ms 防抖）
    var assetSearchEl = document.getElementById('asset-search');
    if (assetSearchEl) {
        var searchTimer;
        assetSearchEl.addEventListener('input', function () {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(function () {
                assetSearchQuery = assetSearchEl.value.trim();
                loadAssetLibrary();
            }, 300);
        });
    }

    // 新增素材按钮
    document.getElementById('btn-add-asset')?.addEventListener('click', function () {
        assetEditingId = null;
        document.getElementById('asset-form-title').textContent = '新增素材';
        document.getElementById('asset-category').value = 'product';
        document.getElementById('asset-name').value = '';
        document.getElementById('asset-description').value = '';
        document.getElementById('asset-keywords').value = '';
        setAssetImageUrl('');
        var localImageInput = document.getElementById('asset-local-image');
        if (localImageInput) localImageInput.value = '';
        document.getElementById('modal-asset-form').style.display = 'flex';
    });

    document.getElementById('btn-upload-asset-image')?.addEventListener('click', function () {
        document.getElementById('asset-local-image')?.click();
    });

    document.getElementById('asset-local-image')?.addEventListener('change', function () {
        var file = this.files && this.files[0];
        uploadAssetImageFile(file, { autoDescribe: false }).then(function () {
            loadAssetLibrary();
        });
    });

    document.getElementById('asset-image-url')?.addEventListener('input', function () {
        renderAssetImagePreview(this.value.trim());
    });

    // 保存素材
    document.getElementById('btn-save-asset')?.addEventListener('click', function () {
        var data = {
            category: document.getElementById('asset-category').value,
            name: document.getElementById('asset-name').value.trim(),
            description: document.getElementById('asset-description').value.trim(),
            keywords: document.getElementById('asset-keywords').value.split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean),
            imageUrl: document.getElementById('asset-image-url').value.trim(),
        };
        if (!data.name) { showToast('请输入素材名称', 'error'); return; }
        var url, method;
        if (assetEditingId) {
            url = '/asset-library/' + assetEditingId;
            method = 'PUT';
        } else {
            url = '/asset-library';
            method = 'POST';
        }
        apiClient(url, { method: method, body: data }).then(function () {
            showToast(assetEditingId ? '素材已更新' : '素材已创建');
            document.getElementById('modal-asset-form').style.display = 'none';
            loadAssetLibrary();
        }).catch(function (e) { showToast('保存失败：' + e.message, 'error'); });
    });

    // ===== 素材库拖拽上传 + AI 自动入库 =====
    var assetUploadInput = document.createElement('input');
    assetUploadInput.type = 'file';
    assetUploadInput.accept = 'image/jpeg,image/png,image/webp';
    assetUploadInput.multiple = true;
    assetUploadInput.style.display = 'none';
    document.body.appendChild(assetUploadInput);

    // 在素材库 Tab 区域添加拖拽上传事件
    var assetViewSection = document.getElementById('view-asset-library');
    if (assetViewSection) {
        assetViewSection.addEventListener('dragover', function (e) {
            e.preventDefault();
            e.stopPropagation();
            this.style.outline = '2px dashed var(--accent)';
            this.style.outlineOffset = '-4px';
        });
        assetViewSection.addEventListener('dragleave', function (e) {
            e.preventDefault();
            this.style.outline = '';
            this.style.outlineOffset = '';
        });
        assetViewSection.addEventListener('drop', function (e) {
            e.preventDefault();
            this.style.outline = '';
            this.style.outlineOffset = '';
            var files = e.dataTransfer.files;
            if (files.length > 0) handleAssetImageUpload(files);
        });
    }

    function handleAssetImageUpload(files) {
        uploadAssetImageFile(files && files[0], { autoDescribe: true }).then(function () {
            loadAssetLibrary();
        });
    }

    function openAssetFormForReview(id, desc) {
        var item = desc;
        assetEditingId = id;
        document.getElementById('asset-form-title').textContent = '确认素材信息';
        document.getElementById('asset-category').value = desc.suggestedCategory || 'product';
        document.getElementById('asset-name').value = desc.suggestedName || '未命名素材';
        document.getElementById('asset-description').value = desc.description || '';
        document.getElementById('asset-keywords').value = (desc.keywords || []).join(', ');
        setAssetImageUrl(desc.imageUrl || '');
        document.getElementById('modal-asset-form').style.display = 'flex';
    }

    // ===== 视频生成 @自动补全 =====
    (function () {
        var videoBriefInput = document.getElementById('video-brief');
        var videoDropdown = null;
        var videoDebounce = null;
        if (videoBriefInput) {
            videoDropdown = document.createElement('div');
            videoDropdown.id = 'video-asset-dropdown';
            videoDropdown.style.cssText = 'position:absolute;z-index:1000;background:var(--bg-card);border:1px solid var(--border);border-radius:8px;max-height:240px;overflow-y:auto;width:320px;box-shadow:0 4px 12px rgba(0,0,0,0.15);display:none;padding:0.25rem;';
            videoBriefInput.parentElement.style.position = 'relative';
            videoBriefInput.parentElement.appendChild(videoDropdown);
            videoBriefInput.addEventListener('input', function () {
                var val = this.value;
                var cursorPos = this.selectionStart;
                var textBeforeCursor = val.substring(0, cursorPos);
                var atMatch = textBeforeCursor.match(/@(\S*)$/);
                if (atMatch) {
                    var query = atMatch[1].toLowerCase();
                    clearTimeout(videoDebounce);
                    videoDebounce = setTimeout(function () {
                        apiClient('/asset-library?search=' + encodeURIComponent(query)).then(function (items) {
                            if (!items || items.length === 0) { videoDropdown.style.display = 'none'; return; }
                            var categoryLabels = { product: '产品', character: '人物', scene: '场景', style: '风格' };
                            var groups = {};
                            items.slice(0, 12).forEach(function (a) { var g = categoryLabels[a.category] || '其他'; if (!groups[g]) groups[g] = []; groups[g].push(a); });
                            var html = '';
                            Object.keys(groups).forEach(function (g) {
                                html += '<div style="padding:2px 8px;font-size:11px;color:var(--muted);font-weight:600;">' + g + '</div>';
                                groups[g].forEach(function (a) {
                                    html += '<div class="asset-dropdown-item" data-asset-name="' + a.name + '" style="padding:4px 8px;cursor:pointer;border-radius:4px;font-size:13px;" onmouseover="this.style.background=\'var(--bg-tertiary)\'" onmouseout="this.style.background=\'transparent\'">' +
                                        '<span style="font-weight:600;">@' + a.name + '</span></div>';
                                });
                            });
                            videoDropdown.innerHTML = html;
                            var rect = videoBriefInput.getBoundingClientRect();
                            var parentRect = videoBriefInput.parentElement.getBoundingClientRect();
                            videoDropdown.style.top = (rect.bottom - parentRect.top + 2) + 'px';
                            videoDropdown.style.left = (rect.left - parentRect.left) + 'px';
                            videoDropdown.style.display = 'block';
                            videoDropdown.querySelectorAll('.asset-dropdown-item').forEach(function (item) {
                                item.onmousedown = function (e) {
                                    e.preventDefault();
                                    var name = this.getAttribute('data-asset-name');
                                    var input = videoBriefInput;
                                    var before = input.value.substring(0, input.selectionStart);
                                    var after = input.value.substring(input.selectionStart);
                                    var newBefore = before.replace(/@\S*$/, '@' + name + ' ');
                                    input.value = newBefore + after;
                                    input.selectionStart = input.selectionEnd = newBefore.length;
                                    input.focus();
                                    videoDropdown.style.display = 'none';
                                    renderAssetTags('video-brief', 'video-asset-tags-container');
                                };
                            });
                        });
                    }, 300);
                } else { clearTimeout(videoDebounce); videoDropdown.style.display = 'none'; }
            });
            document.addEventListener('click', function (e) {
                if (videoDropdown && !videoDropdown.contains(e.target) && e.target !== videoBriefInput) videoDropdown.style.display = 'none';
            });
        }
    })();

    // ===== 20. Initialize =====
    function init() {
        loadDashboard();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
